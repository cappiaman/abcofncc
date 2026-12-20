// ==============================================================================
// OUTLOOK OAUTH & WHATSAPP CLOUD API INTEGRATIONS PANEL (Primary Admin Only)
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
  testWhatsAppMessage,
} from '../../lib/comms';

export const IntegrationsPanel: React.FC = () => {
  const [status, setStatus] = useState<CommsIntegrationStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isConnectingOutlook, setIsConnectingOutlook] = useState(false);
  const [isTestingWa, setIsTestingWa] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Outlook inputs
  const [outlookClientId, setOutlookClientId] = useState('');
  const [outlookClientSecret, setOutlookClientSecret] = useState('');
  const [outlookTenantId, setOutlookTenantId] = useState('common');

  // WhatsApp inputs
  const [waPhoneId, setWaPhoneId] = useState('');
  const [waWabaId, setWaWabaId] = useState('');
  const [waToken, setWaToken] = useState('');
  const [waDisplayPhone, setWaDisplayPhone] = useState('');
  const [waTestTargetPhone, setWaTestTargetPhone] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const redirectUri = getOutlookRedirectUri();

  const loadStatus = async () => {
    setIsLoading(true);
    try {
      const st = await fetchCommsStatus();
      if (st) {
        setStatus(st);
        setOutlookTenantId(st.outlook_tenant_id || 'common');
        setWaDisplayPhone(st.whatsapp_display_number || '');
      }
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
        outlook_client_id: outlookClientId.trim() || undefined,
        outlook_client_secret: outlookClientSecret.trim() || undefined,
        outlook_tenant_id: outlookTenantId.trim() || 'common',
        whatsapp_phone_number_id: waPhoneId.trim() || undefined,
        whatsapp_business_account_id: waWabaId.trim() || undefined,
        whatsapp_access_token: waToken.trim() || undefined,
        whatsapp_display_number: waDisplayPhone.trim(),
      });
      setStatus(updated);
      setOutlookClientId('');
      setOutlookClientSecret('');
      setWaPhoneId('');
      setWaToken('');
      setFeedback({ type: 'success', text: 'Integration credentials saved securely on Supabase Edge server.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save credentials.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConnectOutlook = async () => {
    setFeedback(null);
    setIsConnectingOutlook(true);
    try {
      if (outlookClientId.trim() || outlookClientSecret.trim()) {
        await saveCommsConfig({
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
      setStatus(updated);
      setFeedback({ type: 'success', text: 'Outlook account disconnected.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to disconnect Outlook.' });
    } finally {
      setIsConnectingOutlook(false);
    }
  };

  const handleTestWhatsApp = async () => {
    setFeedback(null);
    if (!waTestTargetPhone.trim()) {
      setFeedback({ type: 'error', text: 'Enter a recipient WhatsApp number to send the test ping.' });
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
      setFeedback({ type: 'error', text: err?.message || 'WhatsApp test send failed.' });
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
            <span>Outlook Email &amp; WhatsApp PDF Automation</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Connect your Microsoft Outlook (`ulpala1@outlook.com`) and Meta WhatsApp Cloud API once so
            CA Letterhead PDFs send automatically as real file attachments.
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
        {/* Card 1: Outlook OAuth */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Mail className="w-4 h-4 text-sky-400" />
                <span>Microsoft Outlook (OAuth2)</span>
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Sends emails with CA PDF attachments directly from your Outlook inbox.
              </p>
            </div>
            {status?.outlook_connected ? (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shrink-0">
                CONNECTED
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                NOT CONNECTED
              </span>
            )}
          </div>

          {status?.outlook_connected && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-bold text-emerald-300 truncate">{status.outlook_email}</div>
                <div className="text-[11px] text-slate-400">
                  {status.outlook_name || 'Connected Outlook Mailbox'} • Ready to attach PDFs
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

          {/* Azure Redirect URI Helper */}
          <div className="p-3 rounded-xl bg-black/80 border border-slate-800 space-y-2 text-[11px]">
            <div className="font-semibold text-sky-300">Azure App Registration Setup:</div>
            <ol className="list-decimal list-inside space-y-1 text-slate-400">
              <li>
                Open{' '}
                <a
                  href="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-400 underline inline-flex items-center gap-0.5"
                >
                  Azure App Registrations <ExternalLink className="w-2.5 h-2.5" />
                </a>{' '}
                → New registration (Personal + Work accounts).
              </li>
              <li>
                Add <strong>Web Redirect URI</strong>:
              </li>
            </ol>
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
            <p className="text-[10px] text-slate-500">
              Add Delegated permissions: <span className="text-slate-300">User.Read</span>,{' '}
              <span className="text-slate-300">Mail.Send</span>,{' '}
              <span className="text-slate-300">offline_access</span>, then create a Client Secret.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Application (Client) ID{' '}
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
                placeholder={
                  status?.outlook_has_app
                    ? 'Leave blank to keep saved Client ID'
                    : 'Paste Azure Application (client) ID'
                }
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 outline-none"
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
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Tenant ID</label>
                <input
                  type="text"
                  value={outlookTenantId}
                  onChange={(e) => setOutlookTenantId(e.target.value)}
                  placeholder="common"
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 outline-none"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConnectOutlook}
              disabled={isConnectingOutlook || (!status?.outlook_has_app && !outlookClientId.trim())}
              className="fyn-btn-primary px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 disabled:opacity-45"
            >
              {isConnectingOutlook ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              <span>
                {status?.outlook_connected ? 'Reconnect Outlook Account' : 'Connect Outlook Account'}
              </span>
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

          <div className="p-3 rounded-xl bg-black/80 border border-slate-800 space-y-1 text-[11px] text-slate-400">
            <div className="font-semibold text-emerald-300">Meta Developer Cloud Setup:</div>
            <p>
              In{' '}
              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noreferrer"
                className="text-emerald-400 underline inline-flex items-center gap-0.5"
              >
                Meta for Developers <ExternalLink className="w-2.5 h-2.5" />
              </a>{' '}
              → WhatsApp → API Setup, copy your <strong>Phone Number ID</strong> and a{' '}
              <strong>Permanent System User Token</strong> (with{' '}
              <span className="text-slate-200">whatsapp_business_messaging</span>).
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
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-emerald-500 outline-none"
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
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-emerald-500 outline-none"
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
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-emerald-500 outline-none"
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
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:border-emerald-500 outline-none"
              />
            </div>
          </div>

          {/* Test WhatsApp Ping */}
          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={waTestTargetPhone}
              onChange={(e) => setWaTestTargetPhone(e.target.value)}
              placeholder="Test WhatsApp +91..."
              className="flex-1 min-w-[150px] bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-emerald-500 outline-none"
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
