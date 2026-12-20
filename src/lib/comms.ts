// ==============================================================================
// OUTLOOK OAUTH & WHATSAPP CLOUD API CLIENT HELPERS
// Calls Supabase Edge Function `integration-comms` (never exposes secrets to browser)
// ==============================================================================

import { CommsIntegrationStatus } from '../types';
import { supabase } from './supabase';

export async function invokeComms<T = any>(payload: Record<string, unknown>): Promise<T> {
  let {
    data: { session },
  } = await supabase.auth.getSession();

  const isExpiring = Boolean(
    session?.expires_at && session.expires_at * 1000 < Date.now() + 30_000
  );
  if (!session?.access_token || isExpiring) {
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.data.session) {
      session = refreshed.data.session;
    }
  }

  const headers: Record<string, string> = {};
  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  const { data, error } = await supabase.functions.invoke('integration-comms', {
    body: payload,
    headers,
  });

  if (error) {
    // Try extracting detailed error from FunctionsHttpError context if present
    let detail = error.message || 'Edge Function invocation failed';
    try {
      const ctx = (error as any).context;
      if (ctx && typeof ctx.json === 'function') {
        const errJson = await ctx.json();
        if (errJson?.error) detail = errJson.error;
      }
    } catch {
      // ignore parse failures
    }
    throw new Error(detail);
  }

  if (data && (data as any).error) {
    throw new Error(String((data as any).error));
  }

  return data as T;
}

export async function fetchCommsStatus(): Promise<CommsIntegrationStatus | null> {
  try {
    const res = await invokeComms<{ status: CommsIntegrationStatus }>({ action: 'status' });
    return res.status;
  } catch (err) {
    console.warn('fetchCommsStatus error:', err);
    return null;
  }
}

export async function saveCommsConfig(config: {
  email_mode?: string;
  smtp_host?: string;
  smtp_port?: number;
  smtp_user?: string;
  smtp_pass?: string;
  smtp_from_name?: string;
  email_reply_to?: string;
  resend_api_key?: string;
  resend_from_email?: string;
  outlook_client_id?: string;
  outlook_client_secret?: string;
  outlook_tenant_id?: string;
  whatsapp_phone_number_id?: string;
  whatsapp_business_account_id?: string;
  whatsapp_access_token?: string;
  whatsapp_display_number?: string;
  whatsapp_enabled?: boolean;
}): Promise<CommsIntegrationStatus> {
  const res = await invokeComms<{ ok: boolean; status: CommsIntegrationStatus }>({
    action: 'save_config',
    ...config,
  });
  return res.status;
}

export function getOutlookRedirectUri(): string {
  return `${window.location.origin}/`;
}

export async function startOutlookOAuth(): Promise<string> {
  const res = await invokeComms<{ url: string }>({
    action: 'outlook_auth_url',
    redirectUri: getOutlookRedirectUri(),
  });
  return res.url;
}

export async function completeOutlookOAuth(code: string): Promise<{
  connected_email: string;
  status: CommsIntegrationStatus;
}> {
  return await invokeComms({
    action: 'outlook_exchange_code',
    code,
    redirectUri: getOutlookRedirectUri(),
  });
}

export async function disconnectOutlook(): Promise<CommsIntegrationStatus> {
  const res = await invokeComms<{ ok: boolean; status: CommsIntegrationStatus }>({
    action: 'outlook_disconnect',
  });
  return res.status;
}

export async function sendOutlookWithPdf(params: {
  to: string;
  cc?: string;
  subject: string;
  bodyText: string;
  attachmentName?: string;
  attachmentBase64?: string;
}): Promise<{ ok: boolean; sent_from: string }> {
  return await invokeComms({
    action: 'send_outlook_email',
    ...params,
    attachmentContentType: 'application/pdf',
  });
}

export async function sendWhatsAppWithPdf(params: {
  toPhone: string;
  filename?: string;
  pdfBase64?: string;
  caption?: string;
  messageText?: string;
}): Promise<{ ok: boolean; message_id: string; to: string }> {
  return await invokeComms({
    action: 'send_whatsapp_document',
    ...params,
  });
}

export async function testWhatsAppMessage(toPhone: string): Promise<{ ok: boolean; message_id: string }> {
  return await invokeComms({
    action: 'test_whatsapp',
    toPhone,
  });
}

export const WHATSAPP_OFFICIAL_SENDER_DIGITS = '918766334509';

export function buildExpenseReplyUrl(
  expenseId: string,
  mode: 'chat' | 'clarify' = 'chat'
): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://abcofncc.in';
  return `${origin}/?expense=${encodeURIComponent(expenseId)}&open=${mode}`;
}

export function buildActivateWhatsAppAlertsUrl(senderPhone?: string): string {
  const digits = normalizeWhatsAppDigits(senderPhone || WHATSAPP_OFFICIAL_SENDER_DIGITS);
  const target = digits.length >= 10 ? digits : WHATSAPP_OFFICIAL_SENDER_DIGITS;
  return `https://wa.me/${target}?text=${encodeURIComponent('Hi')}`;
}

/**
 * Fire-and-forget dual-channel WhatsApp notification via official Cloud API
 * (`+91 87663 34509` / ABC of NCC). Never throws or blocks in-app actions if
 * a recipient hasn't opened their free 24-hour window yet.
 */
export async function notifyExpenseWhatsApp(params: {
  expenseId?: string;
  recipientUserIds?: string[];
  notifyRole?: 'users' | 'reviewers';
  messageText: string;
}): Promise<{ ok: boolean; sentCount: number; skippedReason?: string }> {
  try {
    const res = await invokeComms<{
      ok?: boolean;
      sent?: Array<{ userId: string }>;
      skipped?: Array<{ userId: string; reason: string }>;
    }>({
      action: 'notify_whatsapp_expense',
      expenseId: params.expenseId,
      recipientUserIds: params.recipientUserIds,
      notifyRole: params.notifyRole || 'users',
      messageText: params.messageText,
    });
    return {
      ok: Boolean(res?.ok),
      sentCount: Array.isArray(res?.sent) ? res.sent.length : 0,
      skippedReason: Array.isArray(res?.skipped) && res.skipped.length > 0 ? res.skipped[0].reason : undefined,
    };
  } catch (err) {
    console.warn('WhatsApp auto-notify skipped:', err);
    return { ok: false, sentCount: 0, skippedReason: 'request_failed' };
  }
}

export async function testEmailMessage(toEmail: string): Promise<{ ok: boolean; sent_from: string }> {
  return await invokeComms({
    action: 'test_email',
    to: toEmail,
  });
}

/**
 * Trigger native OS Share Sheet with the real PDF attached (mobile browsers & macOS Safari/Chrome)
 */
export async function sharePdfNatively(params: {
  blob: Blob;
  fileName: string;
  title: string;
  text: string;
}): Promise<boolean> {
  try {
    const nav = navigator as any;
    if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') {
      return false;
    }
    const file = new File([params.blob], params.fileName, { type: 'application/pdf' });
    if (!nav.canShare({ files: [file] })) {
      return false;
    }
    await nav.share({
      files: [file],
      title: params.title,
      text: params.text,
    });
    return true;
  } catch (err) {
    console.warn('Native PDF share cancelled/unsupported:', err);
    return false;
  }
}

export function normalizeWhatsAppDigits(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return '91' + digits;
  if (digits.startsWith('0') && digits.length === 11) return '91' + digits.slice(1);
  return digits;
}

/**
 * Publish a generated PDF temporarily/permanently to Storage `shared_pdfs/` to obtain
 * a direct HTTPS PDF download link for zero-setup WhatsApp & Mail sharing.
 */
export async function uploadSharedPdfAndGetUrl(blob: Blob, fileName: string): Promise<string> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const storagePath = `shared_pdfs/${safeName}`;
  const { error } = await supabase.storage.from('receipts').upload(storagePath, blob, {
    contentType: 'application/pdf',
    cacheControl: '3600',
    upsert: true,
  });
  if (error) {
    throw new Error(error.message || 'Failed to upload shared PDF.');
  }
  const { data } = supabase.storage.from('receipts').getPublicUrl(storagePath);
  return data.publicUrl;
}

/**
 * Zero-setup WhatsApp PDF dispatch:
 * 1) Tries native OS share sheet with real .pdf file (works directly on Mobile/Safari)
 * 2) Otherwise uploads PDF for a direct download URL, downloads locally, and opens wa.me
 */
export async function launchWhatsAppWithPdfFallback(params: {
  toPhone: string;
  blob: Blob;
  fileName: string;
  title: string;
  messageText: string;
}): Promise<{ mode: 'native_share' | 'wa_me_link'; pdfUrl?: string }> {
  const shared = await sharePdfNatively({
    blob: params.blob,
    fileName: params.fileName,
    title: params.title,
    text: params.messageText,
  });
  if (shared) {
    return { mode: 'native_share' };
  }

  let pdfUrl = '';
  try {
    pdfUrl = await uploadSharedPdfAndGetUrl(params.blob, params.fileName);
  } catch (err) {
    console.warn('Shared PDF URL fallback warning:', err);
  }

  // Trigger local download as convenience so user can also drop file directly
  const dlUrl = URL.createObjectURL(params.blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = params.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);

  const digits = normalizeWhatsAppDigits(params.toPhone);
  const fullText = pdfUrl
    ? `${params.messageText}\n\n📄 Official Letterhead CA PDF Download:\n${pdfUrl}`
    : params.messageText;
  const waUrl = digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(fullText)}`
    : `https://wa.me/?text=${encodeURIComponent(fullText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');

  return { mode: 'wa_me_link', pdfUrl };
}
