// ==============================================================================
// OUTLOOK / SMTP / RESEND EMAIL & WHATSAPP CLOUD API INTEGRATIONS PANEL
// Supports:
//   1. Easy SMTP (Gmail App Password / Hostinger / Outlook SMTP — Zero Azure!)
//   2. Resend HTTP API (Free 3,000 emails/mo — Zero Azure!)
//   3. Microsoft Outlook OAuth2 (Azure Entra ID App)
//   4. Meta WhatsApp Business Cloud API (PDF Document Auto-Send)
// ==============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Mail,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import { CommsIntegrationStatus } from '../../types';
import {
  disconnectOutlook,
  fetchCommsStatus,
  getOutlookRedirectUri,
  saveCommsConfig,
  startOutlookOAuth,
  testEmailMessage,
  testWhatsAppMessage,
} from '../../lib/comms';

export const IntegrationsPanel: React.FC = () => {
  const [status, setStatus] = useState<CommsIntegrationStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isConnectingOutlook, setIsConnectingOutlook] = useState(false);
  const [isTestingWa, setIsTestingWa] = useState(false);
  const [isTestingEmail, setIsTestingEmail] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Selected Email Tab
  const [emailMode, setEmailMode] = useState<'smtp' | 'resend' | 'outlook_oauth'>('smtp');

  // Easy SMTP Fields
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFromName, setSmtpFromName] = useState('Ulpala / ABC Accounts');
  const [emailReplyTo, setEmailReplyTo] = useState('ulpala1@outlook.com');
  const [testTargetEmail, setTestTargetEmail] = useState('ulpala1@outlook.com');

  // Resend API Fields
  const [resendApiKey, setResendApiKey] = useState('');
  const [resendFromEmail, setResendFromEmail] = useState('accounts@abcofncc.in');

  // Outlook OAuth Fields
  const [outlookClientId, setOutlookClientId] = useState('');
  const [outlookClientSecret, setOutlookClientSecret] = useState('');
  const [outlookTenantId, setOutlookTenantId] = useState('common');

  // WhatsApp Fields
  const [waPhoneId, setWaPhoneId] = useState('');
  const [waWabaId, setWaWabaId] = useState('');
  const [waToken, setWaToken] = useState('');
  const [waDisplayPhone, setWaDisplayPhone] = useState('');
  const [waTestTargetPhone, setWaTestTargetPhone] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const redirectUri = getOutlookRedirectUri();

  const applyStatus = (st: CommsIntegrationStatus) => {
    setStatus(st);
    if (st.email_mode === 'smtp' || st.email_mode === 'resend' || st.email_mode === 'outlook_oauth') {
      setEmailMode(st.email_mode);
    } else if (st.outlook_connected) {
      setEmailMode('outlook_oauth');
    } else if (st.smtp_configured) {
      setEmailMode('smtp');
    }
    if (st.smtp_host) setSmtpHost(st.smtp_host);
    if (st.smtp_port) setSmtpPort(String(st.smtp_port));
    if (st.smtp_user) setSmtpUser(st.smtp_user);
    if (st.smtp_from_name) setSmtpFromName(st.smtp_from_name);
    if (st.email_reply_to) setEmailReplyTo(st.email_reply_to);
    if (st.resend_from_email) setResendFromEmail(st.resend_from_email);
    setOutlookTenantId(st.outlook_tenant_id || 'common');
    setWaDisplayPhone(st.whatsapp_display_number || '');
  };

  const loadStatus = async () => {
    setIsLoading(true);
    try {
      const st = await fetchCommsStatus();
      if (st) applyStatus(st);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleCopyRedirectUri = () => {
    navigator.clipboard?.writeText(redirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsSaving(true);
    try {
      const updated = await saveCommsConfig({
        email_mode: emailMode,
        smtp_host: smtpHost.trim(),
        smtp_port: parseInt(smtpPort, 10) || 587,
        smtp_user: smtpUser.trim(),
        smtp_pass: smtpPass.trim() || undefined,
        smtp_from_name: smtpFromName.trim(),
        email_reply_to: emailReplyTo.trim(),
        resend_api_key: resendApiKey.trim() || undefined,
        resend_from_email: resendFromEmail.trim(),
        outlook_client_id: outlookClientId.trim() || undefined,
        outlook_client_secret: outlookClientSecret.trim() || undefined,
        outlook_tenant_id: outlookTenantId.trim() || 'common',
        whatsapp_phone_number_id: waPhoneId.trim() || undefined,
        whatsapp_business_account_id: waWabaId.trim() || undefined,
        whatsapp_access_token: waToken.trim() || undefined,
        whatsapp_display_number: waDisplayPhone.trim(),
      });
      applyStatus(updated);
      setSmtpPass('');
      setResendApiKey('');
      setOutlookClientId('');
      setOutlookClientSecret('');
      setWaPhoneId('');
      setWaToken('');
      setFeedback({
        type: 'success',
        text: 'Integration credentials saved securely on Supabase Edge server.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save credentials.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestEmail = async () => {
    setFeedback(null);
    if (!testTargetEmail.trim()) {
      setFeedback({ type: 'error', text: 'Enter an email address to send the test message.' });
      return;
    }
    setIsTestingEmail(true);
    try {
      const res = await testEmailMessage(testTargetEmail.trim());
      setFeedback({
        type: 'success',
        text: `Test email delivered cleanly from ${res.sent_from} to ${testTargetEmail.trim()}!`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Test email failed.' });
    } finally {
      setIsTestingEmail(false);
    }
  };

  const handleConnectOutlook = async () => {
    setFeedback(null);
    setIsConnectingOutlook(true);
    try {
      if (outlookClientId.trim() || outlookClientSecret.trim()) {
        await saveCommsConfig({
          email_mode: 'outlook_oauth',
          outlook_client_id: outlookClientId.trim() || undefined,
          outlook_client_secret: outlookClientSecret.trim() || undefined,
          outlook_tenant_id: outlookTenantId.trim() || 'common',
        });
      }
      const authUrl = await startOutlookOAuth();
      window.location.href = authUrl;
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not start Outlook OAuth.' });
      setIsConnectingOutlook(false);
    }
  };

  const handleDisconnectOutlook = async () => {
    setFeedback(null);
    setIsConnectingOutlook(true);
    try {
      const updated = await disconnectOutlook();
      applyStatus(updated);
      setFeedback({ type: 'success', text: 'Outlook OAuth disconnected.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to disconnect Outlook.' });
    } finally {
      setIsConnectingOutlook(false);
    }
  };

  const handleTestWhatsApp = async () => {
    setFeedback(null);
    if (!waTestTargetPhone.trim()) {
      setFeedback({ type: 'error', text: 'Enter a recipient WhatsApp number to send test ping.' });
      return;
    }
    setIsTestingWa(true);
    try {
      const res = await testWhatsAppMessage(waTestTargetPhone.trim());
      setFeedback({
        type: 'success',
        text: `Test WhatsApp message sent (ID: ${res.message_id || 'ok'})!`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'WhatsApp test failed.' });
    } finally {
      setIsTestingWa(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Overview Header */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-400" />
            <span>Email (Outlook / SMTP / Resend) &amp; WhatsApp PDF Automation</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Send CA Letterhead PDFs automatically as real email &amp; WhatsApp attachments. Use{' '}
            <strong>Easy SMTP</strong> (Gmail App Password / Hostinger / Outlook) with{' '}
            <strong>Reply-To: ulpala1@outlook.com</strong> for instant setup without Azure Portal!
          </p>
        </div>

        <button
          type="button"
          onClick={loadStatus}
          className="px-3 py-1.5 rounded-xl bg-black border border-slate-800 hover:border-sky-400 text-xs text-slate-300 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Status</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-start gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
          )}
          <span className="break-words">{feedback.text}</span>
        </div>
      )}

      <form onSubmit={handleSaveCredentials} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card 1: Email Sending (Easy SMTP / Resend / Outlook OAuth) */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Mail className="w-4 h-4 text-sky-400" />
                <span>Automated Email + PDF Attachments</span>
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {status?.email_ready
                  ? `Active: ${status.email_sender_display}`
                  : 'Choose Easy SMTP (fastest), Resend API, or Outlook OAuth.'}
              </p>
            </div>
            {status?.email_ready ? (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shrink-0">
                READY
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                NOT CONFIGURED
              </span>
            )}
          </div>

          {/* Provider Switcher Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black border border-slate-800 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setEmailMode('smtp')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                emailMode === 'smtp' ? 'fyn-pill-active text-sky-300' : 'text-slate-400'
              }`}
            >
              Easy SMTP ★
            </button>
            <button
              type="button"
              onClick={() => setEmailMode('resend')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                emailMode === 'resend' ? 'fyn-pill-active text-sky-300' : 'text-slate-400'
              }`}
            >
              Resend API
            </button>
            <button
              type="button"
              onClick={() => setEmailMode('outlook_oauth')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                emailMode === 'outlook_oauth' ? 'fyn-pill-active text-sky-300' : 'text-slate-400'
              }`}
            >
              Outlook OAuth
            </button>
          </div>

          {emailMode === 'smtp' && (
            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded-xl bg-black/70 border border-slate-800 space-y-2 text-[11px]">
                <div className="font-semibold text-sky-300">
                  1-Click SMTP Presets (Zero Azure Directory Needed):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSmtpHost('smtp.gmail.com');
                      setSmtpPort('465');
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-200"
                  >
                    Gmail App Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSmtpHost('smtp.hostinger.com');
                      setSmtpPort('465');
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-200"
                  >
                    Hostinger (abcofncc.in)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSmtpHost('smtp-mail.outlook.com');
                      setSmtpPort('587');
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-200"
                  >
                    Outlook SMTP
                  </button>
                </div>
                <p className="text-[10px] text-slate-400">
                  Tip: With Gmail (`amanatnccindia@gmail.com` + 16-char Google App Password) or
                  Hostinger Email, set <strong>Reply-To</strong> to{' '}
                  <span className="text-sky-300 font-mono">ulpala1@outlook.com</span> so all CA replies
                  go straight to your Outlook inbox!
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-slate-300 font-medium mb-1">SMTP Host</label>
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Port</label>
                  <input
                    type="text"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    placeholder="465"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">SMTP Email / User</label>
                  <input
                    type="email"
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder="amanatnccindia@gmail.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    App Password / SMTP Pass{' '}
                    {status?.smtp_configured && (
                      <span className="text-[10px] text-emerald-400">(Saved)</span>
                    )}
                  </label>
                  <input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={status?.smtp_configured ? 'Leave blank if unchanged' : '16-char App Password'}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Sender Display Name</label>
                  <input
                    type="text"
                    value={smtpFromName}
                    onChange={(e) => setSmtpFromName(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Reply-To Email (Your Outlook)
                  </label>
                  <input
                    type="email"
                    value={emailReplyTo}
                    onChange={(e) => setEmailReplyTo(e.target.value)}
                    placeholder="ulpala1@outlook.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
            </div>
          )}

          {emailMode === 'resend' && (
            <div className="space-y-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-black/70 border border-slate-800 text-[11px] text-slate-400">
                Free 3,000 emails/month at{' '}
                <a
                  href="https://resend.com/api-keys"
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-400 underline"
                >
                  resend.com/api-keys
                </a>
                . Supports PDF attachments reliably over HTTPS with zero SMTP blocking.
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Resend API Key{' '}
                  {status?.resend_configured && (
                    <span className="text-[10px] text-emerald-400">(Saved)</span>
                  )}
                </label>
                <input
                  type="password"
                  value={resendApiKey}
                  onChange={(e) => setResendApiKey(e.target.value)}
                  placeholder={status?.resend_configured ? 'Leave blank if unchanged' : 're_...'}
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Verified From Email</label>
                  <input
                    type="email"
                    value={resendFromEmail}
                    onChange={(e) => setResendFromEmail(e.target.value)}
                    placeholder="accounts@abcofncc.in"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Reply-To (Outlook)</label>
                  <input
                    type="email"
                    value={emailReplyTo}
                    onChange={(e) => setEmailReplyTo(e.target.value)}
                    placeholder="ulpala1@outlook.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
            </div>
          )}

          {emailMode === 'outlook_oauth' && (
            <div className="space-y-3 text-xs">
              {status?.outlook_connected && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-emerald-300 truncate">{status.outlook_email}</div>
                    <div className="text-[11px] text-slate-400">
                      {status.outlook_name || 'Connected Outlook Mailbox'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDisconnectOutlook}
                    disabled={isConnectingOutlook}
                    className="px-2.5 py-1.5 rounded-lg bg-black border border-rose-500/40 text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                  >
                    <Unlink className="w-3 h-3" />
                    <span>Disconnect</span>
                  </button>
                </div>
              )}

              <div className="p-3 rounded-xl bg-black/80 border border-slate-800 space-y-2 text-[11px]">
                <div className="font-semibold text-amber-300">
                  Azure Directory Note (for personal @outlook.com):
                </div>
                <p className="text-slate-400">
                  If Azure says <em>&quot;outside of a directory has been deprecated&quot;</em>, click{' '}
                  <strong>&quot;signing up for Azure&quot;</strong> (free Entra directory) OR switch to{' '}
                  <strong>Easy SMTP ★</strong> above so you don&apos;t need Azure at all!
                </p>
                <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-sky-300">
                  <span className="truncate">{redirectUri}</span>
                  <button
                    type="button"
                    onClick={handleCopyRedirectUri}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedUri ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedUri ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Azure Application (Client) ID{' '}
                  {status?.outlook_has_app && (
                    <span className="text-[10px] text-emerald-400 font-mono">
                      (Saved: {status.outlook_client_id_masked})
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  value={outlookClientId}
                  onChange={(e) => setOutlookClientId(e.target.value)}
                  placeholder="Azure Client ID"
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Client Secret Value</label>
                  <input
                    type="password"
                    value={outlookClientSecret}
                    onChange={(e) => setOutlookClientSecret(e.target.value)}
                    placeholder="Leave blank if unchanged"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Tenant ID</label>
                  <input
                    type="text"
                    value={outlookTenantId}
                    onChange={(e) => setOutlookTenantId(e.target.value)}
                    placeholder="common"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleConnectOutlook}
                disabled={isConnectingOutlook || (!status?.outlook_has_app && !outlookClientId.trim())}
                className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 disabled:opacity-45"
              >
                {isConnectingOutlook ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
                <span>Connect Outlook Account</span>
              </button>
            </div>
          )}

          {/* Test Email Bar */}
          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={testTargetEmail}
              onChange={(e) => setTestTargetEmail(e.target.value)}
              placeholder="Test email recipient"
              className="flex-1 min-w-[160px] bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            />
            <button
              type="button"
              onClick={handleTestEmail}
              disabled={isTestingEmail || !status?.email_ready}
              className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
            >
              {isTestingEmail ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Test Email</span>
            </button>
          </div>
        </div>

        {/* Card 2: WhatsApp Cloud API */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-400" />
                <span>WhatsApp Business Cloud API</span>
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Uploads and delivers the Letterhead CA PDF directly to Worker &amp; CA WhatsApp.
              </p>
            </div>
            {status?.whatsapp_configured ? (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shrink-0">
                READY
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                NOT CONFIGURED
              </span>
            )}
          </div>

          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1 text-[11px] text-emerald-200">
            <div className="font-semibold text-emerald-300">
              Built-In WhatsApp + PDF Link Ready Out of the Box!
            </div>
            <p className="text-slate-300">
              Even without Meta Cloud API, clicking <strong>WhatsApp PDF</strong> on any voucher or CA
              Report automatically generates a secure PDF download link &amp; opens your WhatsApp
              (or attaches the real file on mobile). Below is <em>optional</em> only if you have a{' '}
              <a
                href="https://business.facebook.com/"
                target="_blank"
                rel="noreferrer"
                className="text-emerald-300 underline inline-flex items-center gap-0.5"
              >
                Meta Business Suite <ExternalLink className="w-2.5 h-2.5" />
              </a>{' '}
              WhatsApp Cloud API account.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Phone Number ID{' '}
                  {status?.whatsapp_configured && (
                    <span className="text-[10px] text-emerald-400 font-mono">
                      ({status.whatsapp_phone_number_id_masked})
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  value={waPhoneId}
                  onChange={(e) => setWaPhoneId(e.target.value)}
                  placeholder={status?.whatsapp_configured ? 'Saved (leave blank)' : 'e.g. 49281726354...'}
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  WhatsApp Business Account ID
                </label>
                <input
                  type="text"
                  value={waWabaId}
                  onChange={(e) => setWaWabaId(e.target.value)}
                  placeholder="Optional WABA ID"
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Permanent Access Token (System User)
              </label>
              <input
                type="password"
                value={waToken}
                onChange={(e) => setWaToken(e.target.value)}
                placeholder={status?.whatsapp_configured ? 'Leave blank to keep saved token' : 'EAAG...'}
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Sender Display Number
              </label>
              <input
                type="text"
                value={waDisplayPhone}
                onChange={(e) => setWaDisplayPhone(e.target.value)}
                placeholder="+91 70118 86476"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-400">
              Test Recipient Phone Number (with country code, e.g. +917011886476)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="tel"
                value={waTestTargetPhone}
                onChange={(e) => setWaTestTargetPhone(e.target.value)}
                placeholder="+917011886476"
                className="flex-1 min-w-[150px] bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono"
              />
              <button
                type="button"
                onClick={handleTestWhatsApp}
                disabled={isTestingWa || !status?.whatsapp_configured}
                className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
              >
                {isTestingWa ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Test WhatsApp</span>
              </button>
            </div>
          </div>
        </div>

        {/* Save Credentials Bar */}
        <div className="lg:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="fyn-btn-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50"
          >
            {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Saving Credentials...' : 'Save Integration Settings'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
