// ==============================================================================
// SEND VOUCHER MODAL (OUTLOOK EMAIL + WHATSAPP WITH LETTERHEAD PDF ATTACHMENT)
// ==============================================================================

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Mail,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  Share2,
  X,
  AlertCircle,
} from 'lucide-react';
import { Company, CommsIntegrationStatus, Expense, Reimbursement } from '../../types';
import {
  buildReimbursementPdf,
  BuiltReimbursementPdf,
  getDigitalSignatureEmailFooter,
} from '../../lib/reimbursementPdf';
import {
  fetchCommsStatus,
  launchWhatsAppWithPdfFallback,
  sendOutlookWithPdf,
  sendWhatsAppWithPdf,
  sharePdfNatively,
} from '../../lib/comms';
import { formatDate, formatINR } from '../../lib/utils';

interface SendVoucherModalProps {
  isOpen: boolean;
  reimbursement: Reimbursement | null;
  linkedExpenses: Expense[];
  company?: Company;
  defaultChannel?: 'outlook' | 'whatsapp';
  defaultTarget?: 'ca' | 'worker';
  workerPhoneFallback?: string;
  onClose: () => void;
  onOpenIntegrationsSetup?: () => void;
}

export const SendVoucherModal: React.FC<SendVoucherModalProps> = ({
  isOpen,
  reimbursement,
  linkedExpenses,
  company,
  defaultChannel = 'outlook',
  defaultTarget = 'ca',
  workerPhoneFallback = '',
  onClose,
  onOpenIntegrationsSetup,
}) => {
  const [channel, setChannel] = useState<'outlook' | 'whatsapp'>(defaultChannel);
  const [target, setTarget] = useState<'ca' | 'worker' | 'custom'>(defaultTarget);
  const [toEmail, setToEmail] = useState('');
  const [ccEmail, setCcEmail] = useState('');
  const [toPhone, setToPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [messageText, setMessageText] = useState('');

  const [commsStatus, setCommsStatus] = useState<CommsIntegrationStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [builtPdf, setBuiltPdf] = useState<BuiltReimbursementPdf | null>(null);
  const [isBuildingPdf, setIsBuildingPdf] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen || !reimbursement) return;
    setChannel(defaultChannel);
    setTarget(defaultTarget);
    setFeedback(null);
    setBuiltPdf(null);

    const caEmail = company?.ca_email || '';
    const workerEmail = reimbursement.recipient_email || '';
    const caPhone = company?.ca_phone || '';
    const workerPhone = reimbursement.recipient_phone || workerPhoneFallback || '';

    setToEmail(defaultTarget === 'worker' ? workerEmail : caEmail || workerEmail);
    setCcEmail(defaultTarget === 'ca' && workerEmail ? workerEmail : '');
    setToPhone(defaultTarget === 'worker' ? workerPhone : caPhone || workerPhone);

    const dates = linkedExpenses.map((e) => e.expense_date).filter(Boolean).sort();
    const periodText =
      dates.length > 0 && dates[0] !== dates[dates.length - 1]
        ? `${formatDate(dates[0])} to ${formatDate(dates[dates.length - 1])}`
        : formatDate(dates[0] || reimbursement.payment_date);

    setSubject(
      `Reimbursement Voucher ${reimbursement.voucher_code} — ${reimbursement.recipient_name} (${formatINR(
        reimbursement.total_amount
      )})`
    );

    const lines = [
      `Dear ${defaultTarget === 'worker' ? reimbursement.recipient_name : company?.ca_name || 'Sir/Madam'},`,
      '',
      `Please find attached the official Company Letterhead CA Reimbursement PDF for ${reimbursement.voucher_code}.`,
      `• Company: ${company?.name || 'Ulpala Solution Pvt Ltd'}`,
      `• Paid To: ${reimbursement.recipient_name} (${reimbursement.recipient_role_label})`,
      `• Expense Period: ${periodText}`,
      `• Total Settled: ${formatINR(reimbursement.total_amount)} (${reimbursement.expense_count} transactions)`,
      `• Payment Mode: ${reimbursement.payment_method}${
        reimbursement.payment_reference ? ` | UTR/Ref: ${reimbursement.payment_reference}` : ''
      }`,
      ...(reimbursement.payment_slip_drive_url
        ? [`• Payout Slip Drive Link: ${reimbursement.payment_slip_drive_url}`]
        : []),
      '',
      'Regards,',
      reimbursement.approved_by_name || 'Accounts Team',
      '',
      getDigitalSignatureEmailFooter({
        signerName: reimbursement.approved_by_name || 'Authorised Signatory',
        companyName: company?.name || 'Ulpala Solution Pvt Ltd',
        documentRef: reimbursement.voucher_code,
        issueDate: formatDate(reimbursement.payment_date),
      }),
    ];
    setMessageText(lines.join('\n'));

    setIsLoadingStatus(true);
    fetchCommsStatus()
      .then((st) => setCommsStatus(st))
      .finally(() => setIsLoadingStatus(false));

    setIsBuildingPdf(true);
    buildReimbursementPdf({
      reimbursement,
      expenses: linkedExpenses,
      company,
    })
      .then((res) => setBuiltPdf(res))
      .catch((err) => console.warn('PDF prebuild error:', err))
      .finally(() => setIsBuildingPdf(false));
  }, [isOpen, reimbursement?.id, defaultChannel, defaultTarget]);

  if (!isOpen || !reimbursement) return null;

  const applyPresetTarget = (preset: 'ca' | 'worker') => {
    setTarget(preset);
    if (preset === 'ca') {
      setToEmail(company?.ca_email || '');
      setCcEmail(reimbursement.recipient_email || '');
      setToPhone(company?.ca_phone || '');
    } else {
      setToEmail(reimbursement.recipient_email || '');
      setCcEmail('');
      setToPhone(reimbursement.recipient_phone || workerPhoneFallback || '');
    }
  };

  const handleDownloadPdf = () => {
    if (!builtPdf) return;
    const url = URL.createObjectURL(builtPdf.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = builtPdf.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSendOutlook = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!toEmail.trim()) {
      setFeedback({ type: 'error', text: 'Please enter a recipient email address.' });
      return;
    }

    setIsSending(true);
    try {
      const pdf =
        builtPdf ||
        (await buildReimbursementPdf({
          reimbursement,
          expenses: linkedExpenses,
          company,
        }));
      if (!builtPdf) setBuiltPdf(pdf);

      const res = await sendOutlookWithPdf({
        to: toEmail.trim(),
        cc: ccEmail.trim() || undefined,
        subject: subject.trim(),
        bodyText: messageText,
        attachmentName: pdf.fileName,
        attachmentBase64: pdf.base64,
      });

      setFeedback({
        type: 'success',
        text: `Email with "${pdf.fileName}" sent from ${res.sent_from} to ${toEmail.trim()}!`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to send via Outlook.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!toPhone.trim()) {
      setFeedback({ type: 'error', text: 'Please enter a WhatsApp phone number with country code.' });
      return;
    }

    setIsSending(true);
    try {
      const pdf =
        builtPdf ||
        (await buildReimbursementPdf({
          reimbursement,
          expenses: linkedExpenses,
          company,
        }));
      if (!builtPdf) setBuiltPdf(pdf);

      if (commsStatus?.whatsapp_configured) {
        const res = await sendWhatsAppWithPdf({
          toPhone: toPhone.trim(),
          filename: pdf.fileName,
          pdfBase64: pdf.base64,
          caption: `${reimbursement.voucher_code} • ${formatINR(reimbursement.total_amount)} (${reimbursement.recipient_name})`,
          messageText,
        });

        setFeedback({
          type: 'success',
          text: `PDF "${pdf.fileName}" sent via WhatsApp Cloud API to +${res.to}!`,
        });
      } else {
        const res = await launchWhatsAppWithPdfFallback({
          toPhone: toPhone.trim(),
          blob: pdf.blob,
          fileName: pdf.fileName,
          title: subject,
          messageText,
        });
        setFeedback({
          type: 'success',
          text:
            res.mode === 'native_share'
              ? `Opened device Share Sheet with "${pdf.fileName}" attached!`
              : `WhatsApp opened with your message + direct CA PDF download link (and downloaded "${pdf.fileName}" to attach if preferred).`,
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to send via WhatsApp Cloud API.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleNativeShare = async () => {
    if (!builtPdf) return;
    const shared = await sharePdfNatively({
      blob: builtPdf.blob,
      fileName: builtPdf.fileName,
      title: subject,
      text: messageText,
    });
    if (!shared) {
      handleDownloadPdf();
      setFeedback({
        type: 'success',
        text: `PDF downloaded (${builtPdf.fileName}). Your desktop browser does not support OS file share sheets—attach it or use Outlook/WhatsApp Cloud API above.`,
      });
    }
  };

  const waFallbackUrl = `https://wa.me/${toPhone.replace(/\D/g, '')}?text=${encodeURIComponent(
    messageText
  )}`;
  const mailtoFallbackUrl = `mailto:${encodeURIComponent(toEmail)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(messageText)}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-slate-900/70">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 truncate">
              <Send className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Send Voucher &amp; Letterhead PDF</span>
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {reimbursement.voucher_code} • {formatINR(reimbursement.total_amount)} to{' '}
              {reimbursement.recipient_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Channel Switcher + Attachment Status */}
        <div className="px-4 sm:px-5 pt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-black border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setChannel('outlook');
                setFeedback(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                channel === 'outlook'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email + PDF</span>
              {(commsStatus?.email_ready || commsStatus?.outlook_connected) && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setChannel('whatsapp');
                setFeedback(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                channel === 'whatsapp'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
              {commsStatus?.whatsapp_configured && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            {isBuildingPdf ? (
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-sky-300 inline-flex items-center gap-1.5">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Building Letterhead PDF...
              </span>
            ) : builtPdf ? (
              <button
                type="button"
                onClick={handleDownloadPdf}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 inline-flex items-center gap-1.5 hover:bg-emerald-500/20"
              >
                <Paperclip className="w-3 h-3" />
                <span className="truncate max-w-[180px]">{builtPdf.fileName}</span>
                <span>({Math.round(builtPdf.blob.size / 1024)} KB)</span>
                <Download className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Form */}
        <form
          onSubmit={channel === 'outlook' ? handleSendOutlook : handleSendWhatsApp}
          className="p-4 sm:p-5 space-y-3.5"
        >
          {/* Connection Banner */}
          {!isLoadingStatus && channel === 'outlook' && (
            <div
              className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                commsStatus?.email_ready || commsStatus?.outlook_connected
                  ? 'bg-sky-500/10 border-sky-500/30 text-sky-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              {commsStatus?.email_ready || commsStatus?.outlook_connected ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Email Ready:{' '}
                    <strong>{commsStatus.email_sender_display || commsStatus.outlook_email}</strong> —
                    attaches PDF automatically.
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Email is not configured yet. Set up Easy SMTP, Resend, or Outlook OAuth in
                      Admin Dashboard to auto-attach the PDF.
                    </span>
                  </div>
                  {onOpenIntegrationsSetup && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenIntegrationsSetup();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-400 text-black font-bold text-[11px] shrink-0"
                    >
                      Setup Email →
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {!isLoadingStatus && channel === 'whatsapp' && (
            <div
              className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                commsStatus?.whatsapp_configured
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              {commsStatus?.whatsapp_configured ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    WhatsApp Cloud API Ready
                    {commsStatus.whatsapp_display_number
                      ? ` (${commsStatus.whatsapp_display_number})`
                      : ''}
                     — uploads &amp; sends PDF document directly.
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    WhatsApp Ready: clicking <strong>Send WhatsApp PDF</strong> attaches the PDF via
                    Mobile Share Sheet or opens WhatsApp with a direct PDF download link!
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Recipient Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-400">Quick Recipient:</span>
            <button
              type="button"
              onClick={() => applyPresetTarget('ca')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                target === 'ca'
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                  : 'bg-black border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              CA {company?.ca_name ? `(${company.ca_name})` : ''}
            </button>
            <button
              type="button"
              onClick={() => applyPresetTarget('worker')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                target === 'worker'
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-black border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              Worker ({reimbursement.recipient_name})
            </button>
          </div>

          {channel === 'outlook' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    To Email (comma separated for multiple)
                  </label>
                  <input
                    type="text"
                    value={toEmail}
                    onChange={(e) => {
                      setToEmail(e.target.value);
                      setTarget('custom');
                    }}
                    placeholder="ca@firm.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    CC (Optional)
                  </label>
                  <input
                    type="text"
                    value={ccEmail}
                    onChange={(e) => setCcEmail(e.target.value)}
                    placeholder="worker@domain.com"
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Recipient WhatsApp Number (with country code, e.g. +9198...)
              </label>
              <input
                type="text"
                value={toPhone}
                onChange={(e) => {
                  setToPhone(e.target.value);
                  setTarget('custom');
                }}
                placeholder="+917011886476"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-emerald-500 outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Message
            </label>
            <textarea
              rows={5}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
            />
          </div>

          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              )}
              <span className="break-words">{feedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-2">
              {channel === 'outlook' ? (
                <a
                  href={mailtoFallbackUrl}
                  className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-slate-500 text-xs text-slate-300 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Mail App</span>
                </a>
              ) : (
                <a
                  href={waFallbackUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-slate-500 text-xs text-slate-300 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>WhatsApp Web Text</span>
                </a>
              )}

              <button
                type="button"
                onClick={handleNativeShare}
                disabled={!builtPdf}
                className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Share2 className="w-3.5 h-3.5 text-sky-400" />
                <span>Share PDF File</span>
              </button>
            </div>

            {channel === 'outlook' ? (
              <button
                type="submit"
                disabled={
                  isSending ||
                  isBuildingPdf ||
                  !(commsStatus?.email_ready || commsStatus?.outlook_connected)
                }
                className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 disabled:opacity-45"
              >
                {isSending ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                <span>Send Email + PDF</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={isSending || isBuildingPdf}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold inline-flex items-center gap-2 disabled:opacity-45"
              >
                {isSending ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>Send WhatsApp PDF</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
