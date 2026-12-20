// ==============================================================================
// SUPABASE EDGE FUNCTION: integration-comms
// Purpose:
// 1. Admin configuration for Outlook OAuth (Microsoft Graph) & WhatsApp Cloud API
// 2. Microsoft Identity v2 OAuth authorize URL & token exchange (with refresh)
// 3. Send Outlook Emails with CA Letterhead PDF attachments (/me/sendMail)
// 4. Send WhatsApp Business Cloud API Document messages with PDF attachments
// ==============================================================================

import { createClient } from "npm:@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface IntegrationSettingsRow {
  id: string;
  email_mode: string;
  outlook_client_id: string;
  outlook_client_secret: string;
  outlook_tenant_id: string;
  outlook_connected_email: string;
  outlook_connected_name: string;
  outlook_refresh_token: string;
  outlook_access_token: string;
  outlook_token_expires_at: string | null;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_pass: string;
  smtp_from_name: string;
  email_reply_to: string;
  resend_api_key: string;
  resend_from_email: string;
  whatsapp_phone_number_id: string;
  whatsapp_business_account_id: string;
  whatsapp_access_token: string;
  whatsapp_display_number: string;
  whatsapp_enabled: boolean;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function maskValue(val: string): string {
  const s = (val || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "••••" + s.slice(-2);
  return s.slice(0, 4) + "••••" + s.slice(-4);
}

function sanitizeStatus(settings: IntegrationSettingsRow) {
  const outlookConnected = Boolean(
    settings.outlook_refresh_token && settings.outlook_connected_email
  );
  const smtpConfigured = Boolean(
    settings.smtp_host?.trim() && settings.smtp_user?.trim() && settings.smtp_pass?.trim()
  );
  const resendConfigured = Boolean(settings.resend_api_key?.trim());
  const emailReady = outlookConnected || smtpConfigured || resendConfigured;
  const emailSenderDisplay = outlookConnected
    ? settings.outlook_connected_email
    : smtpConfigured
    ? `${settings.smtp_user}${settings.email_reply_to ? ` (Reply-To: ${settings.email_reply_to})` : ''}`
    : resendConfigured
    ? `${settings.resend_from_email || 'accounts@abcofncc.in'}${
        settings.email_reply_to ? ` (Reply-To: ${settings.email_reply_to})` : ''
      }`
    : '';

  return {
    email_mode: settings.email_mode || (smtpConfigured ? 'smtp' : resendConfigured ? 'resend' : 'outlook_oauth'),
    email_ready: emailReady,
    email_sender_display: emailSenderDisplay,
    email_reply_to: settings.email_reply_to || 'ulpala1@outlook.com',
    smtp_configured: smtpConfigured,
    smtp_host: settings.smtp_host || '',
    smtp_port: Number(settings.smtp_port) || 587,
    smtp_user: settings.smtp_user || '',
    smtp_from_name: settings.smtp_from_name || 'Ulpala / ABC Accounts',
    resend_configured: resendConfigured,
    resend_from_email: settings.resend_from_email || 'accounts@abcofncc.in',
    outlook_has_app: Boolean(settings.outlook_client_id?.trim()),
    outlook_tenant_id: settings.outlook_tenant_id || "common",
    outlook_client_id_masked: maskValue(settings.outlook_client_id || ""),
    outlook_connected: outlookConnected,
    outlook_email: settings.outlook_connected_email || "",
    outlook_name: settings.outlook_connected_name || "",
    whatsapp_configured: Boolean(
      settings.whatsapp_phone_number_id?.trim() && settings.whatsapp_access_token?.trim()
    ),
    whatsapp_phone_number_id_masked: maskValue(settings.whatsapp_phone_number_id || ""),
    whatsapp_display_number: settings.whatsapp_display_number || "",
    whatsapp_enabled: Boolean(settings.whatsapp_enabled),
  };
}

function normalizePhone(raw: string): string {
  const digits = (raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return "91" + digits;
  }
  if (digits.startsWith("0") && digits.length === 11) {
    return "91" + digits.slice(1);
  }
  return digits;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.includes(",") ? b64.split(",").pop() || "" : b64;
  const binary = atob(clean.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function ensureOutlookAccessToken(
  serviceClient: any,
  settings: IntegrationSettingsRow
): Promise<{ accessToken: string; email: string }> {
  if (!settings.outlook_client_id || !settings.outlook_refresh_token) {
    throw new Error("Outlook account is not connected yet. Connect Outlook in Admin Dashboard.");
  }

  const expiresAt = settings.outlook_token_expires_at
    ? new Date(settings.outlook_token_expires_at).getTime()
    : 0;
  if (settings.outlook_access_token && expiresAt > Date.now() + 90_000) {
    return {
      accessToken: settings.outlook_access_token,
      email: settings.outlook_connected_email,
    };
  }

  const tenant = (settings.outlook_tenant_id || "common").trim() || "common";
  const form = new URLSearchParams({
    client_id: settings.outlook_client_id.trim(),
    refresh_token: settings.outlook_refresh_token,
    grant_type: "refresh_token",
    scope: "offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send",
  });
  if (settings.outlook_client_secret?.trim()) {
    form.set("client_secret", settings.outlook_client_secret.trim());
  }

  const tokenResp = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const tokenData = await tokenResp.json();
  if (!tokenResp.ok || !tokenData.access_token) {
    throw new Error(
      `Outlook token refresh failed: ${tokenData.error_description || tokenData.error || tokenResp.status}`
    );
  }

  const nextExpiry = new Date(Date.now() + (Number(tokenData.expires_in) || 3500) * 1000).toISOString();
  await serviceClient
    .from("integration_settings")
    .update({
      outlook_access_token: tokenData.access_token,
      outlook_refresh_token: tokenData.refresh_token || settings.outlook_refresh_token,
      outlook_token_expires_at: nextExpiry,
      updated_at: new Date().toISOString(),
    })
    .eq("id", "default");

  return {
    accessToken: tokenData.access_token,
    email: settings.outlook_connected_email,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) {
      return jsonResponse({ error: "Unauthorized: missing session token. Please sign in again." }, 401);
    }

    const serviceClient = createClient(supabaseUrl, serviceKey);
    const { data: userData, error: userErr } = await serviceClient.auth.getUser(jwt);
    let authedUser = userData?.user ?? null;
    if (userErr || !authedUser) {
      // Fallback: check via anon client passing jwt explicitly
      const userClient = createClient(supabaseUrl, anonKey);
      const { data: fallbackData, error: fallbackErr } = await userClient.auth.getUser(jwt);
      if (fallbackErr || !fallbackData?.user) {
        return jsonResponse(
          {
            error: `Unauthorized: please sign in again (${userErr?.message || fallbackErr?.message || "invalid session"}).`,
          },
          401
        );
      }
      authedUser = fallbackData.user;
    }

    const { data: profile } = await serviceClient
      .from("profiles")
      .select("id, role, status, email, full_name")
      .eq("id", authedUser.id)
      .single();

    if (!profile || profile.status !== "approved") {
      return jsonResponse({ error: "Forbidden: approved team profile required." }, 403);
    }

    const isAdmin = profile.role === "admin";
    const canManage = profile.role === "admin" || profile.role === "secondary_admin";

    const body = await req.json();
    const action = String(body?.action || "");

    const { data: settingsRow, error: settingsErr } = await serviceClient
      .from("integration_settings")
      .select("*")
      .eq("id", "default")
      .single();

    if (settingsErr || !settingsRow) {
      return jsonResponse({ error: "Integration settings row missing in database." }, 500);
    }
    const settings = settingsRow as IntegrationSettingsRow;

    // 1. STATUS (any approved user can inspect safe connection flags, admins see masked IDs)
    if (action === "status") {
      return jsonResponse({ status: sanitizeStatus(settings) });
    }

    // 2. SAVE CONFIG (Admin only)
    if (action === "save_config") {
      if (!isAdmin) {
        return jsonResponse({ error: "Only Primary Admin can change Outlook/WhatsApp credentials." }, 403);
      }

      const patch: Record<string, unknown> = {
        updated_by: profile.id,
        updated_at: new Date().toISOString(),
      };
      if (typeof body.outlook_client_id === "string" && body.outlook_client_id.trim()) {
        patch.outlook_client_id = body.outlook_client_id.trim();
      }
      if (typeof body.outlook_client_secret === "string" && body.outlook_client_secret.trim()) {
        patch.outlook_client_secret = body.outlook_client_secret.trim();
      }
      if (typeof body.outlook_tenant_id === "string" && body.outlook_tenant_id.trim()) {
        patch.outlook_tenant_id = body.outlook_tenant_id.trim();
      }
      if (typeof body.email_mode === "string" && body.email_mode.trim()) {
        patch.email_mode = body.email_mode.trim();
      }
      if (typeof body.smtp_host === "string") {
        patch.smtp_host = body.smtp_host.trim();
      }
      if (typeof body.smtp_port === "number" || typeof body.smtp_port === "string") {
        const portNum = Number(body.smtp_port);
        if (!isNaN(portNum) && portNum > 0) patch.smtp_port = portNum;
      }
      if (typeof body.smtp_user === "string") {
        patch.smtp_user = body.smtp_user.trim();
      }
      if (typeof body.smtp_pass === "string" && body.smtp_pass.trim()) {
        patch.smtp_pass = body.smtp_pass.trim();
      }
      if (typeof body.smtp_from_name === "string") {
        patch.smtp_from_name = body.smtp_from_name.trim();
      }
      if (typeof body.email_reply_to === "string") {
        patch.email_reply_to = body.email_reply_to.trim();
      }
      if (typeof body.resend_api_key === "string" && body.resend_api_key.trim()) {
        patch.resend_api_key = body.resend_api_key.trim();
      }
      if (typeof body.resend_from_email === "string" && body.resend_from_email.trim()) {
        patch.resend_from_email = body.resend_from_email.trim();
      }
      if (typeof body.whatsapp_phone_number_id === "string" && body.whatsapp_phone_number_id.trim()) {
        patch.whatsapp_phone_number_id = body.whatsapp_phone_number_id.trim();
      }
      if (typeof body.whatsapp_business_account_id === "string" && body.whatsapp_business_account_id.trim()) {
        patch.whatsapp_business_account_id = body.whatsapp_business_account_id.trim();
      }
      if (typeof body.whatsapp_access_token === "string" && body.whatsapp_access_token.trim()) {
        patch.whatsapp_access_token = body.whatsapp_access_token.trim();
        patch.whatsapp_enabled = true;
      }
      if (typeof body.whatsapp_display_number === "string") {
        patch.whatsapp_display_number = body.whatsapp_display_number.trim();
      }
      if (typeof body.whatsapp_enabled === "boolean") {
        patch.whatsapp_enabled = body.whatsapp_enabled;
      }

      const { data: updated, error: updErr } = await serviceClient
        .from("integration_settings")
        .update(patch)
        .eq("id", "default")
        .select("*")
        .single();

      if (updErr) {
        return jsonResponse({ error: updErr.message }, 500);
      }

      return jsonResponse({ ok: true, status: sanitizeStatus(updated as IntegrationSettingsRow) });
    }

    // 3. GENERATE OUTLOOK OAUTH URL (Admin only)
    if (action === "outlook_auth_url") {
      if (!isAdmin) {
        return jsonResponse({ error: "Only Primary Admin can connect Outlook." }, 403);
      }
      if (!settings.outlook_client_id?.trim()) {
        return jsonResponse({ error: "Please save your Microsoft Azure Client ID first." }, 400);
      }
      const redirectUri = String(body.redirectUri || "").trim();
      if (!redirectUri) {
        return jsonResponse({ error: "Missing redirectUri" }, 400);
      }
      const tenant = (settings.outlook_tenant_id || "common").trim() || "common";
      const params = new URLSearchParams({
        client_id: settings.outlook_client_id.trim(),
        response_type: "code",
        redirect_uri: redirectUri,
        response_mode: "query",
        scope: "offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send",
        prompt: "select_account",
        state: "outlook_oauth_abcofncc",
      });

      return jsonResponse({
        url: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${params.toString()}`,
      });
    }

    // 4. EXCHANGE OUTLOOK AUTH CODE FOR TOKENS (Admin only)
    if (action === "outlook_exchange_code") {
      if (!isAdmin) {
        return jsonResponse({ error: "Only Primary Admin can complete Outlook OAuth." }, 403);
      }
      const code = String(body.code || "").trim();
      const redirectUri = String(body.redirectUri || "").trim();
      if (!code || !redirectUri) {
        return jsonResponse({ error: "Missing authorization code or redirectUri." }, 400);
      }

      const tenant = (settings.outlook_tenant_id || "common").trim() || "common";
      const form = new URLSearchParams({
        client_id: settings.outlook_client_id.trim(),
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        scope: "offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send",
      });
      if (settings.outlook_client_secret?.trim()) {
        form.set("client_secret", settings.outlook_client_secret.trim());
      }

      const tokenResp = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      const tokenData = await tokenResp.json();
      if (!tokenResp.ok || !tokenData.access_token) {
        return jsonResponse(
          {
            error: `Microsoft token exchange failed: ${
              tokenData.error_description || tokenData.error || tokenResp.status
            }`,
          },
          400
        );
      }

      // Fetch user profile from Microsoft Graph
      const meResp = await fetch("https://graph.microsoft.com/v1.0/me", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const meData = await meResp.json();
      const email = meData.mail || meData.userPrincipalName || "";
      const name = meData.displayName || "";
      const nextExpiry = new Date(
        Date.now() + (Number(tokenData.expires_in) || 3500) * 1000
      ).toISOString();

      const { data: updated, error: updErr } = await serviceClient
        .from("integration_settings")
        .update({
          outlook_access_token: tokenData.access_token,
          outlook_refresh_token: tokenData.refresh_token || settings.outlook_refresh_token || "",
          outlook_token_expires_at: nextExpiry,
          outlook_connected_email: email,
          outlook_connected_name: name,
          updated_by: profile.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", "default")
        .select("*")
        .single();

      if (updErr) {
        return jsonResponse({ error: updErr.message }, 500);
      }

      return jsonResponse({
        ok: true,
        connected_email: email,
        status: sanitizeStatus(updated as IntegrationSettingsRow),
      });
    }

    // 5. DISCONNECT OUTLOOK (Admin only)
    if (action === "outlook_disconnect") {
      if (!isAdmin) {
        return jsonResponse({ error: "Only Primary Admin can disconnect Outlook." }, 403);
      }
      const { data: updated } = await serviceClient
        .from("integration_settings")
        .update({
          outlook_access_token: "",
          outlook_refresh_token: "",
          outlook_connected_email: "",
          outlook_connected_name: "",
          outlook_token_expires_at: null,
          updated_by: profile.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", "default")
        .select("*")
        .single();

      return jsonResponse({ ok: true, status: sanitizeStatus(updated as IntegrationSettingsRow) });
    }

    // 6. SEND EMAIL WITH OPTIONAL PDF ATTACHMENT (Outlook OAuth / SMTP / Resend)
    if (action === "send_outlook_email" || action === "test_email") {
      if (!canManage) {
        return jsonResponse({ error: "Only Admin or Secondary Admin can send emails." }, 403);
      }
      const toRaw = Array.isArray(body.to) ? body.to : String(body.to || "").split(",");
      const toList = toRaw.map((e: string) => e.trim()).filter(Boolean);
      const ccRaw = Array.isArray(body.cc) ? body.cc : String(body.cc || "").split(",");
      const ccList = ccRaw.map((e: string) => e.trim()).filter(Boolean);
      if (toList.length === 0) {
        return jsonResponse({ error: "Recipient email address is required." }, 400);
      }

      const subject = String(
        body.subject ||
          (action === "test_email"
            ? "Test Email from ExpenseTracker (abcofncc.in)"
            : "Reimbursement Statement & Settlement Voucher")
      );
      const bodyText = String(
        body.bodyText ||
          (action === "test_email"
            ? "Your email connection on ExpenseTracker (abcofncc.in) is working cleanly and ready to deliver CA Letterhead PDF attachments."
            : "")
      );
      const cleanB64 = body.attachmentBase64
        ? String(body.attachmentBase64).includes(",")
          ? String(body.attachmentBase64).split(",").pop() || ""
          : String(body.attachmentBase64)
        : "";
      const attName = String(body.attachmentName || "Reimbursement_Voucher.pdf");

      const outlookConnected = Boolean(
        settings.outlook_refresh_token && settings.outlook_connected_email
      );
      const smtpConfigured = Boolean(
        settings.smtp_host?.trim() && settings.smtp_user?.trim() && settings.smtp_pass?.trim()
      );
      const resendConfigured = Boolean(settings.resend_api_key?.trim());

      const preferred =
        settings.email_mode === "smtp" && smtpConfigured
          ? "smtp"
          : settings.email_mode === "resend" && resendConfigured
          ? "resend"
          : outlookConnected
          ? "outlook_oauth"
          : smtpConfigured
          ? "smtp"
          : resendConfigured
          ? "resend"
          : "";

      if (!preferred) {
        return jsonResponse(
          {
            error:
              "Email is not configured yet. Set up Easy SMTP (Gmail / Hostinger / Outlook App Password), Resend API, or Outlook OAuth inside Admin Dashboard -> Outlook & WA.",
          },
          400
        );
      }

      if (preferred === "smtp") {
        const nodemailer = (await import("npm:nodemailer@6.9.16")).default;
        const port = Number(settings.smtp_port) || 587;
        const transporter = nodemailer.createTransport({
          host: settings.smtp_host.trim(),
          port,
          secure: port === 465,
          auth: {
            user: settings.smtp_user.trim(),
            pass: settings.smtp_pass.trim(),
          },
        });
        const fromHeader = settings.smtp_from_name?.trim()
          ? `"${settings.smtp_from_name.trim()}" <${settings.smtp_user.trim()}>`
          : settings.smtp_user.trim();

        await transporter.sendMail({
          from: fromHeader,
          to: toList.join(", "),
          cc: ccList.length > 0 ? ccList.join(", ") : undefined,
          replyTo: settings.email_reply_to?.trim() || undefined,
          subject,
          text: bodyText,
          html: body.bodyHtml ? String(body.bodyHtml) : undefined,
          attachments: cleanB64
            ? [
                {
                  filename: attName,
                  content: cleanB64,
                  encoding: "base64",
                  contentType: "application/pdf",
                },
              ]
            : undefined,
        });

        return jsonResponse({
          ok: true,
          sent_from: `${settings.smtp_user.trim()}${
            settings.email_reply_to ? ` (Reply-To: ${settings.email_reply_to})` : ""
          }`,
          recipients: toList,
        });
      }

      if (preferred === "resend") {
        const resendFrom = settings.resend_from_email?.trim() || "onboarding@resend.dev";
        const resendRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.resend_api_key.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: settings.smtp_from_name?.trim()
              ? `${settings.smtp_from_name.trim()} <${resendFrom}>`
              : resendFrom,
            to: toList,
            cc: ccList.length > 0 ? ccList : undefined,
            reply_to: settings.email_reply_to?.trim() || undefined,
            subject,
            text: bodyText,
            html: body.bodyHtml ? String(body.bodyHtml) : undefined,
            attachments: cleanB64
              ? [{ filename: attName, content: cleanB64 }]
              : undefined,
          }),
        });
        const resendData = await resendRes.json();
        if (!resendRes.ok) {
          return jsonResponse(
            { error: `Resend API error: ${resendData?.message || JSON.stringify(resendData)}` },
            400
          );
        }
        return jsonResponse({
          ok: true,
          sent_from: resendFrom,
          recipients: toList,
        });
      }

      // Default: Microsoft Graph Outlook OAuth (/me/sendMail)
      const { accessToken, email: senderEmail } = await ensureOutlookAccessToken(
        serviceClient,
        settings
      );

      const messagePayload: any = {
        subject,
        body: {
          contentType: body.bodyHtml ? "HTML" : "Text",
          content: String(body.bodyHtml || bodyText),
        },
        toRecipients: toList.map((address: string) => ({ emailAddress: { address } })),
      };

      if (ccList.length > 0) {
        messagePayload.ccRecipients = ccList.map((address: string) => ({ emailAddress: { address } }));
      }

      if (cleanB64) {
        messagePayload.attachments = [
          {
            "@odata.type": "#microsoft.graph.fileAttachment",
            name: attName,
            contentType: String(body.attachmentContentType || "application/pdf"),
            contentBytes: cleanB64,
          },
        ];
      }

      const sendResp = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: messagePayload,
          saveToSentItems: true,
        }),
      });

      if (!sendResp.ok) {
        const errText = await sendResp.text();
        return jsonResponse(
          { error: `Outlook send failed (${sendResp.status}): ${errText}` },
          400
        );
      }

      return jsonResponse({
        ok: true,
        sent_from: senderEmail,
        recipients: toList,
      });
    }

    // 7. SEND WHATSAPP DOCUMENT (PDF) OR TEXT VIA META WHATSAPP CLOUD API
    if (action === "send_whatsapp_document" || action === "test_whatsapp") {
      if (!canManage) {
        return jsonResponse({ error: "Only Admin or Secondary Admin can send WhatsApp messages." }, 403);
      }
      if (!settings.whatsapp_phone_number_id?.trim() || !settings.whatsapp_access_token?.trim()) {
        return jsonResponse(
          { error: "WhatsApp Cloud API credentials are not configured in Admin Dashboard yet." },
          400
        );
      }

      const toPhone = normalizePhone(String(body.toPhone || ""));
      if (!toPhone || toPhone.length < 10) {
        return jsonResponse({ error: "Valid recipient WhatsApp number with country code is required." }, 400);
      }

      const phoneNumberId = settings.whatsapp_phone_number_id.trim();
      const waToken = settings.whatsapp_access_token.trim();

      if (body.pdfBase64 && action === "send_whatsapp_document") {
        // Upload PDF to Meta Graph Media endpoint
        const pdfBytes = base64ToUint8Array(String(body.pdfBase64));
        const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
        const formData = new FormData();
        formData.append("messaging_product", "whatsapp");
        formData.append("type", "application/pdf");
        formData.append(
          "file",
          pdfBlob,
          String(body.filename || "Reimbursement_Voucher.pdf")
        );

        const mediaResp = await fetch(
          `https://graph.facebook.com/v21.0/${phoneNumberId}/media`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${waToken}`,
            },
            body: formData,
          }
        );
        const mediaData = await mediaResp.json();
        if (!mediaResp.ok || !mediaData.id) {
          return jsonResponse(
            {
              error: `WhatsApp PDF upload failed: ${
                mediaData?.error?.message || JSON.stringify(mediaData)
              }`,
            },
            400
          );
        }

        const filenameStr = String(body.filename || "Reimbursement_Voucher.pdf");
        const templateName = typeof body.templateName === "string" ? body.templateName.trim() : "";
        const templateParams = Array.isArray(body.templateParams)
          ? body.templateParams.map((p: unknown) => String(p ?? "-"))
          : [];

        let msgPayload: Record<string, unknown>;
        if (templateName) {
          msgPayload = {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toPhone,
            type: "template",
            template: {
              name: templateName,
              language: { code: "en_US" },
              components: [
                {
                  type: "header",
                  parameters: [
                    {
                      type: "document",
                      document: { id: mediaData.id, filename: filenameStr },
                    },
                  ],
                },
                ...(templateParams.length > 0
                  ? [
                      {
                        type: "body",
                        parameters: templateParams.map((text) => ({ type: "text", text })),
                      },
                    ]
                  : []),
              ],
            },
          };
        } else {
          msgPayload = {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toPhone,
            type: "document",
            document: {
              id: mediaData.id,
              filename: filenameStr,
              caption: String(body.caption || body.messageText || "").slice(0, 1024),
            },
          };
        }

        const msgResp = await fetch(
          `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${waToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(msgPayload),
          }
        );
        const msgData = await msgResp.json();
        if (!msgResp.ok) {
          return jsonResponse(
            {
              error: `WhatsApp message failed: ${
                msgData?.error?.message || JSON.stringify(msgData)
              }`,
            },
            400
          );
        }

        return jsonResponse({
          ok: true,
          message_id: msgData?.messages?.[0]?.id || "",
          to: toPhone,
        });
      }

      // Test ping: try custom production UTILITY template (`expense_alert_update`) first,
      // then fall back to `hello_world` (Public Test Numbers only) and finally free-form text.
      if (action === "test_whatsapp") {
        const alertResp = await fetch(
          `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${waToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: toPhone,
              type: "template",
              template: {
                name: "expense_alert_update",
                language: { code: "en_US" },
                components: [
                  {
                    type: "body",
                    parameters: [
                      { type: "text", text: profile.full_name || "Team Member" },
                      { type: "text", text: "ABC of NCC" },
                      { type: "text", text: "WhatsApp Cloud API Test" },
                      { type: "text", text: "Live production connection verified!" },
                    ],
                  },
                ],
              },
            }),
          }
        );
        const alertData = await alertResp.json();
        if (alertResp.ok) {
          return jsonResponse({
            ok: true,
            message_id: alertData?.messages?.[0]?.id || "",
            message_status: alertData?.messages?.[0]?.message_status || "accepted",
            to: toPhone,
            mode: "template_expense_alert_update",
          });
        }

        const tplResp = await fetch(
          `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${waToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: toPhone,
              type: "template",
              template: {
                name: "hello_world",
                language: { code: "en_US" },
              },
            }),
          }
        );
        const tplData = await tplResp.json();
        if (tplResp.ok) {
          return jsonResponse({
            ok: true,
            message_id: tplData?.messages?.[0]?.id || "",
            message_status: tplData?.messages?.[0]?.message_status || "accepted",
            to: toPhone,
            mode: "template_hello_world",
          });
        }
        console.warn(
          "Template test fallback to text:",
          alertData?.error?.message,
          tplData?.error?.message
        );
      }

      // Text-only message (requires 24h customer service window)
      const textMsg = String(
        body.messageText || "Hello! WhatsApp Cloud API connected to ExpenseTracker (abcofncc.in)."
      );
      const textResp = await fetch(
        `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${waToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toPhone,
            type: "text",
            text: { preview_url: false, body: textMsg },
          }),
        }
      );
      const textData = await textResp.json();
      if (!textResp.ok) {
        return jsonResponse(
          {
            error: `WhatsApp message failed: ${
              textData?.error?.message || JSON.stringify(textData)
            }`,
          },
          400
        );
      }

      return jsonResponse({
        ok: true,
        message_id: textData?.messages?.[0]?.id || "",
        to: toPhone,
      });
    }

    // 8. DUAL-CHANNEL WHATSAPP ALERT WITH CLICKABLE REPLY DEEP-LINK
    // Safe for approved workers (can only notify admin/secondary_admin on own expense)
    // and admins/secondary_admins (can notify expense owner or payout recipient).
    if (action === "notify_whatsapp_expense") {
      if (!settings.whatsapp_phone_number_id?.trim() || !settings.whatsapp_access_token?.trim()) {
        return jsonResponse({ ok: false, skipped: "whatsapp_not_configured" });
      }

      const expenseId = typeof body.expenseId === "string" ? body.expenseId.trim() : "";
      const messageText = String(body.messageText || "").trim();
      const notifyRole = body.notifyRole === "reviewers" ? "reviewers" : "users";
      const explicitUserIds = Array.isArray(body.recipientUserIds)
        ? body.recipientUserIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
        : [];

      if (!messageText) {
        return jsonResponse({ ok: false, skipped: "empty_message" });
      }

      let targetIds: string[] = [];
      if (notifyRole === "reviewers") {
        // Any approved user may notify reviewers about an expense they own
        if (expenseId) {
          const { data: expRow } = await serviceClient
            .from("expenses")
            .select("user_id")
            .eq("id", expenseId)
            .single();
          if (!canManage && (!expRow || expRow.user_id !== profile.id)) {
            return jsonResponse({ error: "Forbidden: can only notify reviewers for your own expense." }, 403);
          }
        }
        const { data: reviewers } = await serviceClient
          .from("profiles")
          .select("id")
          .eq("status", "approved")
          .in("role", ["admin", "secondary_admin"]);
        targetIds = (reviewers || [])
          .map((r: { id: string }) => r.id)
          .filter((id: string) => id && id !== profile.id);
      } else {
        if (!canManage) {
          return jsonResponse({ error: "Only Admin or Secondary Admin can notify team members." }, 403);
        }
        targetIds = explicitUserIds.filter((id) => id !== profile.id);
      }

      if (targetIds.length === 0) {
        return jsonResponse({ ok: true, sent: [], skipped: [] });
      }

      const { data: recipients } = await serviceClient
        .from("profiles")
        .select("id, full_name, phone")
        .in("id", targetIds);

      const phoneNumberId = settings.whatsapp_phone_number_id.trim();
      const waToken = settings.whatsapp_access_token.trim();
      const sent: Array<{ userId: string; to: string; messageId: string }> = [];
      const skipped: Array<{ userId: string; reason: string }> = [];

      for (const rec of (recipients || []) as Array<{ id: string; full_name: string; phone: string }>) {
        const toPhone = normalizePhone(rec.phone || "");
        if (!toPhone || toPhone.length < 10) {
          skipped.push({ userId: rec.id, reason: "no_phone" });
          continue;
        }
        try {
          const resp = await fetch(
            `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${waToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: toPhone,
                type: "text",
                text: { preview_url: true, body: messageText.slice(0, 1500) },
              }),
            }
          );
          const data = await resp.json();
          if (resp.ok) {
            sent.push({
              userId: rec.id,
              to: toPhone,
              messageId: data?.messages?.[0]?.id || "",
            });
          } else {
            skipped.push({
              userId: rec.id,
              reason: data?.error?.message || `http_${resp.status}`,
            });
          }
        } catch (sendErr: any) {
          skipped.push({ userId: rec.id, reason: sendErr?.message || "fetch_failed" });
        }
      }

      return jsonResponse({ ok: true, sent, skipped });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    console.error("integration-comms error:", err);
    return jsonResponse({ error: err?.message || "Unexpected Edge Function error" }, 500);
  }
});
