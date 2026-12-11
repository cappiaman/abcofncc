// ==============================================================================
// SUPABASE EDGE FUNCTION: parse-receipt
// Purpose: Analyzes 1 or multiple payment/order screenshots (Paytm, PhonePe, GPay,
// Porter, Uber, Invoices, Receipts) using Google Gemini Vision API to extract
// structured expense details. Supports combined multi-screenshot same-order logic.
// ==============================================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface DetectedImageAmount {
  image_index: number;
  role: "payment_app" | "order_bill" | "extra_charge" | "receipt";
  label: string;
  amount: number | null;
}

interface ParseResponse {
  amount: number | null;
  expense_date: string | null; // YYYY-MM-DD
  expense_time: string | null; // HH:MM
  payment_type: string;
  payment_id: string;
  merchant_or_payee: string;
  description: string;
  suggested_category: string;
  suggested_sub_category?: string;
  confidence_score: number;
  low_confidence_fields: string[];
  detected_amounts?: DetectedImageAmount[];
  amount_selection_reason?: string;
  raw_ai_text?: string;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(""));
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
    if (!GEMINI_API_KEY) {
      return new Response(
        JSON.stringify({ error: "Server configuration error: GEMINI_API_KEY is not set." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const images: Array<{ base64: string; mimeType: string }> = [];
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const rawEntries = [...formData.getAll("files"), ...formData.getAll("file")];
      const uniqueFiles: File[] = [];
      for (const entry of rawEntries) {
        if (entry instanceof File && !uniqueFiles.includes(entry)) {
          uniqueFiles.push(entry);
        }
      }

      if (uniqueFiles.length === 0) {
        return new Response(
          JSON.stringify({ error: "No image file provided in multipart form data." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      for (const file of uniqueFiles) {
        const mimeType = file.type || "image/jpeg";
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        images.push({
          base64: uint8ArrayToBase64(bytes),
          mimeType,
        });
      }
    } else {
      // JSON payload
      const json = await req.json();
      if (Array.isArray(json.images) && json.images.length > 0) {
        for (const item of json.images) {
          if (item?.imageBase64) {
            images.push({
              base64: String(item.imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, ""),
              mimeType: item.mimeType || "image/jpeg",
            });
          }
        }
      } else if (json.imageBase64) {
        images.push({
          base64: String(json.imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, ""),
          mimeType: json.mimeType || "image/jpeg",
        });
      }

      if (images.length === 0) {
        return new Response(
          JSON.stringify({ error: "Missing 'imageBase64' or file in request body." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const isMultiImage = images.length > 1;
    const multiImageInstructions = isMultiImage
      ? `
MULTI-IMAGE SAME-ORDER MODE (${images.length} images provided for ONE single order/expense):
- The user has uploaded ${images.length} screenshots for the SAME order/expense (for example: a Porter/Uber/booking/bill screenshot showing base fare ₹750 AND a Payment App screenshot like Paytm/GPay/PhonePe showing ₹800 paid because of extra tip, waiting charge, loading/unloading, or toll).
- Analyze ALL ${images.length} images together carefully!
- For each image, determine its role:
  * "payment_app": A Paytm, PhonePe, Google Pay, BHIM, CRED, Amazon Pay, or bank UPI payment completion screen.
  * "order_bill": A Porter/Uber/Rapido/Zomato/delivery booking screen, vendor bill, or order invoice.
  * "extra_charge": A smaller supplementary payment or extra tip/parking/loading slip on top of an already-paid order.
  * "receipt": Any general receipt.
- CRITICAL FINAL AMOUNT RULE:
  1. If one screenshot is an Order/Booking/Bill (e.g. Porter ₹750) AND another screenshot is a Payment App UPI transfer (e.g. Paid ₹800), the Payment App screenshot shows the ACTUAL total paid including extra charges/tips/waiting/loading! Set "amount" to the Payment App amount (e.g. 800, NOT 750, and do NOT add 750 + 800).
  2. Only sum two amounts if they are clearly TWO SEPARATE payments for one order (e.g. Order/App screen explicitly says "Paid Online ₹750" AND a separate small UPI payment screen shows "Paid ₹50" extra tip/loading -> total 800).
  3. Always prioritize the Payment App screenshot for "payment_type", "payment_id" (UTR/UPI Ref), "expense_date", and "expense_time", while taking order context (service like Porter/Uber, route, item name) from the Order/Booking screenshot!
  4. In "description", summarize clearly including extra charges if the paid amount differs from the order amount (e.g. "Porter delivery (Order ₹750 + ₹50 extra/waiting/loading)").
`
      : "";

    const promptText = `
You are an expert Indian payment receipt, bill & expense OCR extraction engine.
Your task is to analyze the provided image${isMultiImage ? "s" : ""} (which could be ANY format: Paytm, PhonePe, Google Pay, CRED, BHIM, Bank SMS, Porter/Uber/Ola/Rapido booking screenshot, Delhi Metro QR ticket, Metro smart card recharge slip, MCD/NDMC/mall parking slip, Fastag receipt, fuel/petrol pump slip, printed thermal POS cash memo, GST tax invoice, or hand-written vendor receipt).
${multiImageInstructions}
Carefully read ALL text in English, Hindi, and numbers to extract the following structured details:

1. amount (number or null):
   - The final total actual amount paid in INR as a clean float (e.g. 150.00, 800.00, 20.00).
   - Strip all currency symbols (₹, Rs., INR, /-).
   - For UPI screens: The large highlighted paid amount.
   - For invoices/bills: The Grand Total, Net Payable, "कुल राशि", or "Total".
   - For multi-image same-order uploads: Follow the CRITICAL FINAL AMOUNT RULE above (prefer the Payment App screenshot amount when paired with an order/booking screenshot!).

2. expense_date (string "YYYY-MM-DD" or null):
   - The transaction date. Parse formats like "27 Nov 2026", "27/11/2026", "27-11-26", "Today", etc. into strictly YYYY-MM-DD.
   - If only date and month are present, assume the year is 2026.
   - If no date is printed on a cash slip, return null.

3. expense_time (string "HH:MM" in 24-hr format or null):
   - Transaction or entry time (e.g. "09:43", "14:15", "21:30").
   - Convert 12-hour AM/PM to 24-hour (e.g. "03:15 PM" -> "15:15", "10:20 AM" -> "10:20").
   - If absent, return null.

4. payment_type (string):
   - Must be strictly one of:
     * 'Paytm / UPI' (Use for Paytm, PhonePe, GPay, BHIM, CRED, WhatsApp Pay, Amazon Pay, UPI QR scans)
     * 'Cash' (Use for physical cash memos, hand-written slips, parking tickets without digital payment ID, cash receipts)
     * 'Credit / Debit Card' (Use for card swipe POS slips with card number masking, e.g. ****1234)
     * 'Bank Transfer' (Use for NEFT, RTGS, IMPS bank transfer receipts or net banking)
     * 'Petty Cash' (Use for company petty voucher or internal cash slip)

5. payment_id (string):
   - UPI Ref ID, UTR number (e.g. 12-digit number like 433123891024), Paytm Order ID, Bank Ref No, Invoice No, Porter Order ID, Ticket No, or Parking Slip barcode number.
   - Prefer UPI Ref / UTR when a Payment App screenshot is present. If not found, return "".

6. merchant_or_payee (string):
   - The recipient name, shop name, vendor, driver, service (e.g. "Porter - Driver Name"), parking authority, or organization paid.

7. description (string):
   - A clear, concise 3-12 word summary of the expense purpose.
   - For UPI screens: Prioritize user-entered remarks/messages (e.g. "Add a message", "Remarks", "For: site travel").
   - For Porter/Delivery + extra payment: Note the service & extra charge (e.g. "Porter delivery (Order ₹750 + ₹50 extra/loading)").
   - For Metro: Station journey (e.g. "Metro ride from Rajiv Chowk to Noida Sector 18" or "Smart card recharge").
   - For Parking: Location (e.g. "Parking slip at Metro Station").
   - For Petrol: "Fuel refill at Indian Oil".
   - For Bills/Invoices: Main goods purchased (e.g. "Electrical supplies & wiring materials").

8. suggested_category (string):
   - Choose the single best match from:
     * 'Metro' (Delhi Metro, NMRC, metro tickets, card recharges)
     * 'Food & Tea' (Tea stall, snacks, restaurant, lunch, chai, bakery)
     * 'Rickshaw / Auto / Cab' (Auto fare, e-rickshaw, Uber, Ola, Rapido, cab ride)
     * 'Travel' (Bus ticket, train, toll plaza, Fastag, Porter logistics/goods transport, long distance travel)
     * 'Fuel / Vehicle' (Petrol, diesel, CNG, vehicle maintenance, tyre puncture, parking slip)
     * 'Office & Operations' (Printing, stationery, courier, Porter/delivery dispatch, cleaning, office supplies)
     * 'Supplies & Materials' (Hardware, tools, construction, raw material, manufacturing items)
     * 'Client Entertainment' (Client lunch, business dinner, meeting refreshments)
     * 'Petty Cash' (General petty office expense)
     * 'Misc' (Default fallback if unclear)

9. suggested_sub_category (string):
   - A specific sub-category fitting the chosen category, e.g.:
     * Under 'Travel': 'Porter / Logistics', 'Tip / Loading / Waiting', 'Bus / Train', 'Toll / Fastag'
     * Under 'Metro': 'Ticket / QR', 'Smart Card Recharge'
     * Under 'Food & Tea': 'Chai & Snacks', 'Lunch / Meal', 'Dinner', 'Water / Beverages'
     * Under 'Rickshaw / Auto / Cab': 'Auto / E-Rickshaw', 'Uber / Ola / Rapido', 'Waiting Charge'
     * Under 'Fuel / Vehicle': 'Petrol', 'Diesel', 'CNG', 'Parking Slip', 'Maintenance / Repair'
     * Under 'Office & Operations': 'Printing & Stationery', 'Courier / Dispatch', 'Cleaning', 'Internet / Utility'
     * Or "" if unclear.

10. confidence_score (number):
   - Float between 0.0 and 1.0 indicating OCR certainty.

11. low_confidence_fields (string[]):
    - List of any field names that were unreadable, absent, or guessed.

12. detected_amounts (array):
    - For each image (1-based image_index), report:
      { "image_index": number, "role": "payment_app" | "order_bill" | "extra_charge" | "receipt", "label": string (e.g. "Porter Order", "GPay Payment"), "amount": number or null }

13. amount_selection_reason (string):
    - Short human-friendly note explaining the chosen final amount (e.g., "Used Payment App amount ₹800 instead of Order ₹750 (includes ₹50 extra)" or "Single receipt scan").

Return ONLY valid JSON with this exact structure:
{
  "amount": number or null,
  "expense_date": "YYYY-MM-DD" or null,
  "expense_time": "HH:MM" or null,
  "payment_type": string,
  "payment_id": string,
  "merchant_or_payee": string,
  "description": string,
  "suggested_category": string,
  "suggested_sub_category": string,
  "confidence_score": number,
  "low_confidence_fields": string[],
  "detected_amounts": [
    { "image_index": number, "role": string, "label": string, "amount": number or null }
  ],
  "amount_selection_reason": string
}
`;

    // Build parts for Gemini API (prompt + all attached images)
    const parts: Array<Record<string, unknown>> = [{ text: promptText }];
    images.forEach((img, idx) => {
      if (isMultiImage) {
        parts.push({ text: `--- Screenshot ${idx + 1} of ${images.length} ---` });
      }
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.base64,
        },
      });
    });

    // Call Gemini API (using gemini-flash-lite-latest with fallback to gemini-flash-latest)
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${GEMINI_API_KEY}`;

    const geminiRequestBody = {
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        response_mime_type: "application/json",
      },
    };

    let geminiResponse = await fetch(geminiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(geminiRequestBody),
    });

    if (!geminiResponse.ok) {
      // Fallback to gemini-flash-latest if flash-lite is experiencing high load
      const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${GEMINI_API_KEY}`;
      geminiResponse = await fetch(fallbackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(geminiRequestBody),
      });
    }

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      return new Response(
        JSON.stringify({ error: "Gemini Vision API request failed", details: errorText }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const geminiData = await geminiResponse.json();
    const candidateText =
      geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

    let parsedResult: ParseResponse;
    try {
      parsedResult = JSON.parse(candidateText);
    } catch {
      const cleaned = candidateText.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
      parsedResult = JSON.parse(cleaned);
    }

    return new Response(JSON.stringify(parsedResult), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err.message || "Internal server error parsing receipt" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
