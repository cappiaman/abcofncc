// ==============================================================================
// SUPABASE EDGE FUNCTION: sync-expense
// Purpose:
// 1. Google Cloud Service Account OAuth2 JWT Authentication
// 2. Uploads attached receipt image to company's Google Drive folder & renames it
//    strictly to {RECEIPT_CODE}.{ext} (e.g. CO1-20261127-001.jpg)
// 3. Live-syncs / upserts expense data to the company-specific Google Sheet
//    with exact 13 columns in order
// 4. Chronologically sorts the Google Sheet rows (Row 2+) by Date then Time
// 5. Updates Supabase record with drive_file_id, drive_file_url, and sync_status
// ==============================================================================

import { createClient } from "npm:@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface ServiceAccountKey {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
  auth_uri: string;
  token_uri: string;
  auth_provider_x509_cert_url: string;
  client_x509_cert_url: string;
}

interface AttachmentRecord {
  path?: string;
  drive_file_id?: string;
  drive_file_url?: string;
  name?: string;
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

// Convert Base64URL string
function base64UrlEncode(str: string): string {
  const base64 = btoa(str);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Convert PEM PKCS#8 private key string to ArrayBuffer for Web Crypto
function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/[\r\n\s]/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

// Generate Google OAuth2 Access Token using Service Account JWT via Web Crypto API
async function getGoogleAccessToken(serviceAccount: ServiceAccountKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + 3600; // 1 hour

  const header = {
    alg: "RS256",
    typ: "JWT",
  };

  const claimSet = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets",
    aud: serviceAccount.token_uri || "https://oauth2.googleapis.com/token",
    exp: expiry,
    iat: now,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedClaimSet = base64UrlEncode(JSON.stringify(claimSet));
  const unsignedToken = `${encodedHeader}.${encodedClaimSet}`;

  // Import PKCS8 RSA private key
  const keyBuffer = pemToArrayBuffer(serviceAccount.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );

  const encoder = new TextEncoder();
  const signatureBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    encoder.encode(unsignedToken)
  );

  const encodedSignature = base64UrlEncodeBytes(new Uint8Array(signatureBuffer));
  const jwt = `${unsignedToken}.${encodedSignature}`;

  // Request OAuth2 access token
  const tokenResponse = await fetch(serviceAccount.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!tokenResponse.ok) {
    const errText = await tokenResponse.text();
    throw new Error(`Failed to obtain Google access token: ${errText}`);
  }

  const tokenData = await tokenResponse.json();
  return tokenData.access_token;
}

// Headers required in Google Sheets
const SHEET_HEADERS = [
  "Receipt Code",
  "Date",
  "Time",
  "Company",
  "Logged By",
  "Category",
  "Type of Payment",
  "Paid From",
  "Description / Reason",
  "Payment ID / UTR",
  "Amount (INR)",
  "Receipt Link",
  "Last Updated",
];

/** Resolve active tab title and numeric sheetId for a spreadsheet. */
async function resolveSheetTabAndGid(
  sheetId: string,
  preferredTab: string,
  accessToken: string
): Promise<{ tabName: string; sheetGid: number }> {
  let tabName = preferredTab || "Expenses";
  let sheetGid = 0;
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (metaRes.ok) {
      const metaData = await metaRes.json();
      const sheets = metaData.sheets || [];
      let chosen = sheets.find((s: any) => s.properties?.title === tabName);
      if (!chosen) chosen = sheets.find((s: any) => s.properties?.title === "Sheet1");
      if (!chosen && sheets.length > 0) chosen = sheets[0];
      if (chosen?.properties) {
        tabName = chosen.properties.title || tabName;
        sheetGid = chosen.properties.sheetId ?? 0;
      }
    }
  } catch (e) {
    console.warn("Could not inspect sheet metadata:", e);
  }
  return { tabName, sheetGid };
}

/** Highlight reimbursed (green), partial (amber), or clear (white) rows in Google Sheets. */
async function highlightSheetRowsByReceiptCode(
  sheetId: string,
  preferredTab: string,
  greenCodes: string[],
  partialCodes: string[],
  accessToken: string,
  clearCodes: string[] = []
): Promise<number> {
  const greenSet = new Set(greenCodes.map((c) => c.trim()).filter(Boolean));
  const partialSet = new Set(partialCodes.map((c) => c.trim()).filter(Boolean));
  const clearSet = new Set(clearCodes.map((c) => c.trim()).filter(Boolean));
  if (greenSet.size === 0 && partialSet.size === 0 && clearSet.size === 0) return 0;

  const { tabName, sheetGid } = await resolveSheetTabAndGid(sheetId, preferredTab, accessToken);
  const colARes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A:A`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!colARes.ok) {
    throw new Error(`Failed to read Google Sheet Column A: ${await colARes.text()}`);
  }
  const colAData = await colARes.json();
  const rows: string[][] = colAData.values || [];

  const requests: any[] = [];
  for (let r = 1; r < rows.length; r++) {
    const code = rows[r]?.[0]?.trim();
    if (!code) continue;
    const isGreen = greenSet.has(code);
    const isPartial = !isGreen && partialSet.has(code);
    const isClear = !isGreen && !isPartial && clearSet.has(code);
    if (!isGreen && !isPartial && !isClear) continue;

    const bgColor = isGreen
      ? { red: 0.80, green: 0.96, blue: 0.84 }
      : isPartial
      ? { red: 1.0, green: 0.95, blue: 0.78 }
      : { red: 1.0, green: 1.0, blue: 1.0 };

    requests.push({
      repeatCell: {
        range: {
          sheetId: sheetGid,
          startRowIndex: r,
          endRowIndex: r + 1,
          startColumnIndex: 0,
          endColumnIndex: 13,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: bgColor,
            textFormat: {
              foregroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            },
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat.foregroundColor)",
      },
    });
  }

  if (requests.length === 0) return 0;

  const batchRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests }),
    }
  );
  if (!batchRes.ok) {
    throw new Error(`Failed to highlight Google Sheet rows: ${await batchRes.text()}`);
  }
  return requests.length;
}

/** Delete all rows matching receiptCode in Column A (descending index order). */
async function deleteSheetRowsByReceiptCode(
  sheetId: string,
  tabName: string,
  receiptCode: string,
  accessToken: string
): Promise<number> {
  const colARes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A:A`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!colARes.ok) {
    throw new Error(`Failed to read Google Sheet Column A: ${await colARes.text()}`);
  }
  const colAData = await colARes.json();
  const rows: string[][] = colAData.values || [];
  const matchingIndices: number[] = [];
  for (let j = 1; j < rows.length; j++) {
    if (rows[j]?.[0]?.trim() === receiptCode) {
      matchingIndices.push(j);
    }
  }
  if (matchingIndices.length === 0) return 0;

  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!metaRes.ok) {
    throw new Error(`Failed to read Google Sheet metadata: ${await metaRes.text()}`);
  }
  const metaData = await metaRes.json();
  const sheetObj = metaData.sheets?.find((s: any) => s.properties?.title === tabName);
  const sheetGid = sheetObj?.properties?.sheetId ?? 0;

  matchingIndices.sort((a, b) => b - a);
  const delRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: matchingIndices.map((rowIdx) => ({
          deleteDimension: {
            range: {
              sheetId: sheetGid,
              dimension: "ROWS",
              startIndex: rowIdx,
              endIndex: rowIdx + 1,
            },
          },
        })),
      }),
    }
  );
  if (!delRes.ok) {
    throw new Error(`Failed to delete row from Google Sheet: ${await delRes.text()}`);
  }
  return matchingIndices.length;
}

const DEFAULT_DRIVE_WEB_APP_URL =
  "https://script.google.com/macros/s/AKfycbwkjxvkrV0C1CUQZtTOFP4I0Fm5Ix1g9Pl8E7iag4EmolZpujsmgrtmViJhkBAPbTCJBg/exec";

async function uploadStorageFileToDrive(
  supabase: any,
  storagePath: string,
  folderId: string,
  targetFileName: string,
  driveWebAppUrl: string
): Promise<{ fileId: string; url: string }> {
  const { data: fileData, error: downloadErr } = await supabase.storage
    .from("receipts")
    .download(storagePath);

  if (downloadErr || !fileData) {
    throw new Error(`Storage download failed: ${downloadErr?.message || "Empty file"}`);
  }

  const fileBytes = new Uint8Array(await fileData.arrayBuffer());
  const base64Data = uint8ArrayToBase64(fileBytes);

  const appRes = await fetch(driveWebAppUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      folderId,
      fileName: targetFileName,
      base64: base64Data,
      mimeType: fileData.type || "image/jpeg",
    }),
  });

  if (!appRes.ok) {
    throw new Error(`Web App HTTP error: ${await appRes.text()}`);
  }
  const result = await appRes.json();
  if (!result.success || !result.url) {
    throw new Error(result.error || "Web App upload error");
  }
  return { fileId: result.fileId || "", url: result.url };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let parsedExpenseId: string | undefined;
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const GOOGLE_SERVICE_ACCOUNT_KEY = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY");

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("Missing Supabase configuration environment variables.");
    }

    if (!GOOGLE_SERVICE_ACCOUNT_KEY) {
      throw new Error("Missing GOOGLE_SERVICE_ACCOUNT_KEY environment secret.");
    }

    let serviceAccount: ServiceAccountKey;
    try {
      serviceAccount = JSON.parse(GOOGLE_SERVICE_ACCOUNT_KEY);
    } catch {
      throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not a valid JSON string.");
    }

    const body = await req.json();
    const {
      action,
      expense_id,
      old_company_id,
      receipt_code,
      company_id,
      reimbursement_id,
      file_ids,
      file_id,
      image_base64,
      mime_type,
      green_codes,
      partial_codes,
      clear_codes,
    } = body;
    parsedExpenseId = expense_id;
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const driveWebAppUrl = Deno.env.get("GOOGLE_DRIVE_WEB_APP_URL") || DEFAULT_DRIVE_WEB_APP_URL;

    if (action === "mark_reimbursed_rows") {
      if (!company_id) {
        return new Response(
          JSON.stringify({ error: "Missing 'company_id' parameter." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: comp } = await supabase
        .from("companies")
        .select("google_sheet_id, sheet_tab_name")
        .eq("id", company_id)
        .single();

      let highlightedRows = 0;
      if (comp?.google_sheet_id) {
        const accessToken = await getGoogleAccessToken(serviceAccount);
        highlightedRows = await highlightSheetRowsByReceiptCode(
          comp.google_sheet_id,
          comp.sheet_tab_name || "Expenses",
          Array.isArray(green_codes) ? green_codes : [],
          Array.isArray(partial_codes) ? partial_codes : [],
          accessToken,
          Array.isArray(clear_codes) ? clear_codes : []
        );
      }

      return new Response(
        JSON.stringify({ success: true, highlighted_rows: highlightedRows }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "fetch_drive_images") {
      const ids: string[] = Array.isArray(file_ids)
        ? Array.from(new Set(file_ids.map((id: unknown) => String(id || "").trim()).filter(Boolean)))
        : [];
      if (ids.length === 0) {
        return new Response(JSON.stringify({ success: true, images: {} }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const accessToken = await getGoogleAccessToken(serviceAccount);
      const images: Record<string, string> = {};
      await Promise.all(
        ids.slice(0, 40).map(async (fid) => {
          try {
            const mediaRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fid)}?alt=media`,
              { headers: { Authorization: `Bearer ${accessToken}` } }
            );
            if (!mediaRes.ok) return;
            const mime = mediaRes.headers.get("content-type") || "image/jpeg";
            if (!mime.startsWith("image/")) return;
            const bytes = new Uint8Array(await mediaRes.arrayBuffer());
            images[fid] = `data:${mime};base64,${uint8ArrayToBase64(bytes)}`;
          } catch (err) {
            console.warn(`Failed fetching Drive image ${fid}:`, err);
          }
        })
      );

      return new Response(JSON.stringify({ success: true, images }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "overwrite_drive_image") {
      // Strictly service-role-only maintenance action to update a Drive image in place
      // (preserves file_id, URL, name, folder, and all Supabase metadata).
      const authHeader = req.headers.get("Authorization") || "";
      const token = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (!token || token !== SUPABASE_SERVICE_ROLE_KEY) {
        return new Response(JSON.stringify({ error: "Forbidden: service role required." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!file_id || !image_base64) {
        return new Response(JSON.stringify({ error: "Missing file_id or image_base64" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const accessToken = await getGoogleAccessToken(serviceAccount);
      const binStr = atob(String(image_base64));
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const contentType = String(mime_type || "image/jpeg");

      const patchRes = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(String(file_id))}?uploadType=media&fields=id,name,size,mimeType`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": contentType,
          },
          body: bytes,
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return new Response(
          JSON.stringify({ error: `Drive PATCH failed (${patchRes.status}): ${errText}` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const updatedMeta = await patchRes.json();
      return new Response(JSON.stringify({ success: true, file: updatedMeta }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "archive_reimbursement_slip") {
      if (!reimbursement_id) {
        return new Response(JSON.stringify({ error: "Missing 'reimbursement_id' parameter." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: rmb, error: rmbErr } = await supabase
        .from("reimbursements")
        .select("*, company:companies(google_drive_folder_id)")
        .eq("id", reimbursement_id)
        .single();

      if (rmbErr || !rmb) {
        throw new Error(`Reimbursement not found: ${rmbErr?.message || "Unknown ID"}`);
      }

      if (rmb.payment_slip_path && !rmb.payment_slip_drive_id && rmb.company?.google_drive_folder_id) {
        const ext = rmb.payment_slip_path.split(".").pop() || "jpg";
        const fileName = `${rmb.voucher_code}_SLIP.${ext}`;
        const uploaded = await uploadStorageFileToDrive(
          supabase,
          rmb.payment_slip_path,
          rmb.company.google_drive_folder_id,
          fileName,
          driveWebAppUrl
        );
        await supabase
          .from("reimbursements")
          .update({
            payment_slip_drive_id: uploaded.fileId,
            payment_slip_drive_url: uploaded.url,
            updated_at: new Date().toISOString(),
          })
          .eq("id", reimbursement_id);
        try {
          await supabase.storage.from("receipts").remove([rmb.payment_slip_path]);
        } catch (cleanErr) {
          console.warn("Reimbursement slip storage cleanup note:", cleanErr);
        }
        return new Response(
          JSON.stringify({ success: true, drive_file_id: uploaded.fileId, drive_file_url: uploaded.url }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ success: true, skipped: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "delete") {
      if (!receipt_code || !company_id) {
        return new Response(
          JSON.stringify({ error: "Missing 'receipt_code' or 'company_id' for delete action." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: comp } = await supabase
        .from("companies")
        .select("google_sheet_id, sheet_tab_name")
        .eq("id", company_id)
        .single();

      let deletedRows = 0;
      if (comp?.google_sheet_id) {
        const accessToken = await getGoogleAccessToken(serviceAccount);
        const tabName = comp.sheet_tab_name || "Expenses";
        deletedRows = await deleteSheetRowsByReceiptCode(
          comp.google_sheet_id,
          tabName,
          String(receipt_code).trim(),
          accessToken
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          action: "delete",
          deleted_receipt_code: receipt_code,
          deleted_rows: deletedRows,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!expense_id) {
      return new Response(JSON.stringify({ error: "Missing 'expense_id' parameter." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 1. Fetch expense with company and profile details
    const { data: expense, error: fetchErr } = await supabase
      .from("expenses")
      .select(`
        *,
        company:companies(*),
        user:profiles(full_name, email)
      `)
      .eq("id", expense_id)
      .single();

    if (fetchErr || !expense) {
      throw new Error(`Expense not found: ${fetchErr?.message || "Unknown ID"}`);
    }

    const company = expense.company;
    if (!company) {
      throw new Error("Associated company record not found for expense.");
    }

    // Authenticate with Google
    const accessToken = await getGoogleAccessToken(serviceAccount);

    const GOOGLE_DRIVE_WEB_APP_URL =
      Deno.env.get("GOOGLE_DRIVE_WEB_APP_URL") ||
      "https://script.google.com/macros/s/AKfycbwkjxvkrV0C1CUQZtTOFP4I0Fm5Ix1g9Pl8E7iag4EmolZpujsmgrtmViJhkBAPbTCJBg/exec";

    let driveFileId = expense.drive_file_id || "";
    let driveFileUrl = expense.drive_file_url || "";
    let driveUploadError = "";

    // Normalize attachments (supports single receipt_image_path and multi-photo receipt_attachments)
    const rawAttachments: AttachmentRecord[] = Array.isArray(expense.receipt_attachments) && expense.receipt_attachments.length > 0
      ? expense.receipt_attachments.map((a: any) => ({ ...a }))
      : expense.receipt_image_path
      ? [{
          path: expense.receipt_image_path,
          drive_file_id: driveFileId,
          drive_file_url: driveFileUrl,
          name: expense.receipt_code,
        }]
      : [];

    const pathsToClean: string[] = [];

    // 2. Upload all attached receipt images to Google Drive
    for (let idx = 0; idx < rawAttachments.length; idx++) {
      const att = rawAttachments[idx];
      if (!att.path || att.drive_file_id) {
        continue;
      }

      try {
        const extension = att.path.split(".").pop() || "jpg";
        const suffix = rawAttachments.length > 1 ? `_${idx + 1}` : "";
        const targetFileName = `${expense.receipt_code}${suffix}.${extension}`;
        const uploaded = await uploadStorageFileToDrive(
          supabase,
          att.path,
          company.google_drive_folder_id,
          targetFileName,
          driveWebAppUrl
        );
        att.drive_file_id = uploaded.fileId;
        att.drive_file_url = uploaded.url;
        att.name = targetFileName;
        pathsToClean.push(att.path);
        console.log(`Successfully uploaded ${targetFileName} to Google Drive:`, uploaded.url);
      } catch (uploadError: any) {
        console.error(`Error during Drive upload for ${att.path}:`, uploadError);
        driveUploadError = uploadError?.message || String(uploadError);
      }
    }

    // Clean up temporary Supabase Storage files once safely archived to Google Drive
    if (pathsToClean.length > 0) {
      try {
        await supabase.storage.from("receipts").remove(pathsToClean);
      } catch (cleanErr) {
        console.warn("Storage cleanup note:", cleanErr);
      }
    }

    // Populate primary driveFileId / driveFileUrl from first uploaded attachment
    const primaryUploaded = rawAttachments.find((a) => a.drive_file_url);
    if (primaryUploaded) {
      driveFileId = primaryUploaded.drive_file_id || driveFileId;
      driveFileUrl = primaryUploaded.drive_file_url || driveFileUrl;
    }

    const allDriveUrls = rawAttachments
      .map((a) => a.drive_file_url)
      .filter((u): u is string => Boolean(u && u.trim()));

    // 3. Live Sync to Company's Google Sheet
    if (company.google_sheet_id) {
      const sheetId = company.google_sheet_id;
      let tabName = company.sheet_tab_name || "Expenses";

      // Dynamically resolve active tab name in the spreadsheet
      try {
        const metaRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (metaRes.ok) {
          const metaData = await metaRes.json();
          const titles = (metaData.sheets || []).map((s: any) => s.properties?.title);
          if (titles.length > 0) {
            if (titles.includes(tabName)) {
              // configured tabName exists
            } else if (titles.includes("Sheet1")) {
              tabName = "Sheet1";
            } else {
              tabName = titles[0];
            }
          }
        }
      } catch (e) {
        console.warn("Could not inspect sheet tabs:", e);
      }

      // Check if header row exists
      const headerCheckRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A1:M1`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );

      if (!headerCheckRes.ok) {
        const errText = await headerCheckRes.text();
        throw new Error(`Google Sheets range check failed (${tabName}): ${errText}`);
      }

      const headerCheckData = await headerCheckRes.json();
      if (!headerCheckData.values || headerCheckData.values.length === 0) {
        // Write headers
        const putHeaderRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A1:M1?valueInputOption=USER_ENTERED`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ values: [SHEET_HEADERS] }),
          }
        );
        if (!putHeaderRes.ok) {
          throw new Error(`Failed to write headers to Google Sheet: ${await putHeaderRes.text()}`);
        }
      }

      // Read Column A to locate row by Receipt Code
      const colARes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A:A`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!colARes.ok) {
        throw new Error(`Failed to read Column A from Google Sheet: ${await colARes.text()}`);
      }
      const colAData = await colARes.json();
      const existingRows = colAData.values || [];

      let targetRowIndex = -1; // 1-based index for Google Sheets
      for (let i = 0; i < existingRows.length; i++) {
        if (existingRows[i][0] === expense.receipt_code) {
          targetRowIndex = i + 1;
          break;
        }
      }

      const publicStorageUrl = expense.receipt_image_path
        ? `${SUPABASE_URL}/storage/v1/object/public/receipts/${expense.receipt_image_path}`
        : null;
      const receiptLink =
        allDriveUrls.length > 0
          ? allDriveUrls.join("\n")
          : driveFileUrl || publicStorageUrl || "Cash / No Receipt";
      const nowFormatted = new Date().toISOString().replace("T", " ").substring(0, 19);

      // Exact 13 columns
      const categoryLabel = expense.sub_category
        ? `${expense.category} (${expense.sub_category})`
        : expense.category;

      const rowValues = [
        expense.receipt_code,
        expense.expense_date,
        expense.expense_time ? expense.expense_time.substring(0, 5) : "12:00",
        company.name,
        expense.user?.full_name || "Member",
        categoryLabel,
        expense.payment_type,
        expense.paid_from,
        expense.description || "-",
        expense.payment_id || "-",
        Number(expense.amount),
        receiptLink,
        nowFormatted,
      ];

      if (targetRowIndex > 0) {
        // Update row in place
        const updateRange = `${tabName}!A${targetRowIndex}:M${targetRowIndex}`;
        const updateRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ values: [rowValues] }),
          }
        );
        if (!updateRes.ok) {
          throw new Error(`Failed to update row in Google Sheet: ${await updateRes.text()}`);
        }
      } else {
        // Append row
        const appendRange = `${tabName}!A:M`;
        const appendRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ values: [rowValues] }),
          }
        );
        if (!appendRes.ok) {
          throw new Error(`Failed to append row to Google Sheet: ${await appendRes.text()}`);
        }
      }

      // If company changed, remove the row from the old company's sheet
      if (old_company_id && old_company_id !== company.id) {
        try {
          const { data: oldComp } = await supabase
            .from("companies")
            .select("google_sheet_id, sheet_tab_name")
            .eq("id", old_company_id)
            .single();

          if (oldComp?.google_sheet_id) {
            const oldTab = oldComp.sheet_tab_name || "Expenses";
            await deleteSheetRowsByReceiptCode(
              oldComp.google_sheet_id,
              oldTab,
              expense.receipt_code,
              accessToken
            );
          }
        } catch (cleanupErr) {
          console.error("Failed to clean up old sheet row:", cleanupErr);
        }
      }

      // 4. Chronological Date & Time Sorting:
      // Sort rows 2 onwards ascending by Date (Col B, index 1) then Time (Col C, index 2)
      try {
        const metaRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        const metaData = await metaRes.json();
        const sheetObj = metaData.sheets?.find(
          (s: any) => s.properties?.title === tabName
        );
        const sheetGid = sheetObj?.properties?.sheetId || 0;

        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              requests: [
                {
                  sortRange: {
                    range: {
                      sheetId: sheetGid,
                      startRowIndex: 1, // Skip header row
                      startColumnIndex: 0,
                      endColumnIndex: 13,
                    },
                    sortSpecs: [
                      {
                        dimensionIndex: 1, // Column B: Date
                        sortOrder: "ASCENDING",
                      },
                      {
                        dimensionIndex: 2, // Column C: Time
                        sortOrder: "ASCENDING",
                      },
                    ],
                  },
                },
              ],
            }),
          }
        );
      } catch (sortErr) {
        console.error("Sheet chronological sorting warning:", sortErr);
      }

      // Preserve green / amber reimbursement highlight after chronological sort
      if (expense.reimbursement_status === "reimbursed" || expense.reimbursement_status === "partial") {
        try {
          await highlightSheetRowsByReceiptCode(
            sheetId,
            tabName,
            expense.reimbursement_status === "reimbursed" ? [expense.receipt_code] : [],
            expense.reimbursement_status === "partial" ? [expense.receipt_code] : [],
            accessToken
          );
        } catch (hlErr) {
          console.warn("Reimbursement row highlight warning:", hlErr);
        }
      }
    }

    // 5. Update Supabase expense record as Synced
    const fallbackPhotoUrl = expense.receipt_image_path
      ? `${SUPABASE_URL}/storage/v1/object/public/receipts/${expense.receipt_image_path}`
      : null;

    const { error: updateErr } = await supabase
      .from("expenses")
      .update({
        drive_file_id: driveFileId,
        drive_file_url: driveFileUrl || fallbackPhotoUrl,
        receipt_attachments: rawAttachments,
        sync_status: "synced",
        sync_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", expense_id);

    if (updateErr) {
      throw updateErr;
    }

    return new Response(
      JSON.stringify({
        success: true,
        receipt_code: expense.receipt_code,
        drive_file_url: driveFileUrl,
        receipt_attachments: rawAttachments,
        drive_upload_error: driveUploadError || null,
        sync_status: "synced",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    const errorMsg = err.message || "Unknown error during sync";
    console.error("Sync Expense Error:", errorMsg);

    // Record failure in Supabase if possible
    try {
      if (parsedExpenseId) {
        const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
        const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
          const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
          await supabase
            .from("expenses")
            .update({
              sync_status: "failed",
              sync_error: errorMsg,
              updated_at: new Date().toISOString(),
            })
            .eq("id", parsedExpenseId);
        }
      }
    } catch (_) {
      // Ignore inner catch
    }

    return new Response(
      JSON.stringify({ error: errorMsg, sync_status: "failed" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
