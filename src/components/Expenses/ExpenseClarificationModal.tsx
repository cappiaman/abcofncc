// ==============================================================================
// EXPENSE DISAPPROVAL / WORKER CLARIFICATION & PROOF UPLOAD MODAL
// Enables Admin/Secondary Admin to disapprove/query a transaction, notify the
// worker (in-app + WhatsApp), let the worker reply & upload additional proof photos
// (archived cleanly to Google Drive), and clear/approve once verified.
// ==============================================================================

import React, { useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Expense, ReceiptAttachment } from '../../types';
import { resolveAttachmentImageSrc, useDriveImages } from '../../lib/driveImages';
import { supabase, triggerExpenseSync, uploadReceiptFile } from '../../lib/supabase';
import { buildExpenseReplyUrl, normalizeWhatsAppDigits, notifyExpenseWhatsApp } from '../../lib/comms';
import { compressReceiptImage } from '../../lib/imageCompression';
import { formatDate, formatINR } from '../../lib/utils';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Images,
  MessageSquare,
  RefreshCw,
  Send,
  Upload,
  X,
  XCircle,
} from 'lucide-react';

interface ExpenseClarificationModalProps {
  expense: Expense | null;
  onClose: () => void;
  onUpdated: () => void;
}

export const ExpenseClarificationModal: React.FC<ExpenseClarificationModalProps> = ({
  expense,
  onClose,
  onUpdated,
}) => {
  const { user, profile, canManageReimbursements } = useAuth();
  const [adminNote, setAdminNote] = useState(expense?.review_note || '');
  const [workerReply, setWorkerReply] = useState(expense?.worker_reply || '');
  const [newFiles, setNewFiles] = useState<Array<{ file: File; preview: string }>>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sentWhatsAppInfo, setSentWhatsAppInfo] = useState<string | null>(null);
  const [waAutoStatus, setWaAutoStatus] = useState<{ sent: boolean; note: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const existingAttachments: ReceiptAttachment[] = useMemo(() => {
    if (!expense) return [];
    if (Array.isArray(expense.receipt_attachments) && expense.receipt_attachments.length > 0) {
      return expense.receipt_attachments;
    }
    if (expense.receipt_image_path || expense.drive_file_url || expense.drive_file_id) {
      return [
        {
          path: expense.receipt_image_path,
          drive_file_id: expense.drive_file_id,
          drive_file_url: expense.drive_file_url,
          name: expense.receipt_code,
        },
      ];
    }
    return [];
  }, [expense]);

  const driveIds = useMemo(
    () => existingAttachments.map((a) => a.drive_file_id || '').filter(Boolean),
    [existingAttachments]
  );
  const { images: driveCache } = useDriveImages(driveIds);

  if (!expense) return null;

  const isOwner = user?.id === expense.user_id;
  const reviewerName = profile?.full_name || user?.email || 'Admin';
  const submitterName = expense.user?.full_name || 'Team Member';

  const handleFilesAdded = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length === 0) return;
    const processed: Array<{ file: File; preview: string }> = [];
    for (const f of picked) {
      const comp = await compressReceiptImage(f);
      processed.push({ file: comp, preview: URL.createObjectURL(comp) });
    }
    setNewFiles((prev) => [...prev, ...processed]);
    e.target.value = '';
  };

  const removeNewFile = (idx: number) => {
    setNewFiles((prev) => {
      URL.revokeObjectURL(prev[idx].preview);
      return prev.filter((_, i) => i !== idx);
    });
  };

  // Admin / Secondary Admin: Disapprove & notify worker
  const handleDisapprove = async () => {
    if (!adminNote.trim()) {
      setErrorMsg('Write what clarification or proof you need from the worker before disapproving.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from('expenses')
        .update({
          review_status: 'disapproved',
          review_note: adminNote.trim(),
          reviewed_by: reviewerName,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', expense.id);

      if (error) throw error;

      await supabase.from('notifications').insert({
        recipient_user_id: expense.user_id,
        title: `Proof Requested / Disapproved: ${expense.receipt_code} (${formatINR(expense.amount)})`,
        message: `${reviewerName} queried ${expense.receipt_code}: "${adminNote.trim()}". Tap to reply and upload required proof.`,
        type: 'expense_disapproved',
        related_expense_id: expense.id,
      });

      const replyUrl = buildExpenseReplyUrl(expense.id, 'clarify');
      const waMsg = `Hi ${submitterName}, please check expense ${expense.receipt_code} (${formatINR(
        expense.amount
      )} - ${expense.description}). ${reviewerName} requested: "${adminNote.trim()}".\n\nTap here to reply & upload proof:\n${replyUrl}`;
      const waRes = await notifyExpenseWhatsApp({
        expenseId: expense.id,
        recipientUserIds: [expense.user_id],
        notifyRole: 'users',
        messageText: waMsg,
      });
      if (waRes.sentCount > 0) {
        setWaAutoStatus({
          sent: true,
          note: `Auto-sent on WhatsApp to ${submitterName} from ABC of NCC (+91 87663 34509)!`,
        });
      } else if (waRes.skippedReason === 'no_phone') {
        setWaAutoStatus({
          sent: false,
          note: `No phone number saved for ${submitterName} yet — add their number in Admin Dashboard → Users & HR for automatic WhatsApp.`,
        });
      } else {
        setWaAutoStatus({
          sent: false,
          note: `${submitterName} hasn't sent "Hi" to +91 87663 34509 in the last 24 hrs — use the manual button below.`,
        });
      }
      setSentWhatsAppInfo(waMsg);
      onUpdated();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to disapprove expense.');
    } finally {
      setIsSaving(false);
    }
  };

  // Worker: Submit reply & additional proof photos -> notify admins/secondary admins
  const handleWorkerSubmitReply = async () => {
    if (!workerReply.trim() && newFiles.length === 0) {
      setErrorMsg('Enter a reply message or attach at least one proof photo.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const updatedAttachments: ReceiptAttachment[] = [...existingAttachments];
      const companyCode = expense.company?.code || 'CO1';

      for (let i = 0; i < newFiles.length; i++) {
        const suffixCode = `${expense.receipt_code}_proof_${updatedAttachments.length + 1}`;
        const path = await uploadReceiptFile(newFiles[i].file, companyCode, suffixCode);
        const ext = newFiles[i].file.name.split('.').pop() || 'jpg';
        updatedAttachments.push({
          path,
          name: `${suffixCode}.${ext}`,
        });
      }

      const { error } = await supabase
        .from('expenses')
        .update({
          review_status: 'resubmitted',
          worker_reply: workerReply.trim(),
          receipt_attachments: updatedAttachments,
          receipt_image_path: expense.receipt_image_path || updatedAttachments[0]?.path || '',
          sync_status: newFiles.length > 0 ? 'pending' : expense.sync_status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', expense.id);

      if (error) throw error;

      if (newFiles.length > 0) {
        triggerExpenseSync(expense.id);
      }

      // Notify all admins & secondary admins
      const { data: reviewers } = await supabase
        .from('profiles')
        .select('id')
        .eq('status', 'approved')
        .in('role', ['admin', 'secondary_admin']);

      if (reviewers && reviewers.length > 0) {
        const rows = reviewers
          .filter((r: any) => r.id !== user?.id)
          .map((r: any) => ({
            recipient_user_id: r.id,
            title: `Proof Uploaded: ${expense.receipt_code} by ${submitterName}`,
            message: `${submitterName} replied${
              newFiles.length > 0 ? ` & attached ${newFiles.length} new photo(s)` : ''
            }: "${workerReply.trim() || 'Uploaded requested proof'}". Ready for review & clearance.`,
            type: 'expense_resubmitted',
            related_expense_id: expense.id,
          }));
        if (rows.length > 0) {
          await supabase.from('notifications').insert(rows);
          const replyUrl = buildExpenseReplyUrl(expense.id, 'clarify');
          notifyExpenseWhatsApp({
            expenseId: expense.id,
            notifyRole: 'reviewers',
            messageText: `Proof Uploaded for ${expense.receipt_code} by ${submitterName}${
              newFiles.length > 0 ? ` (+${newFiles.length} photo${newFiles.length > 1 ? 's' : ''})` : ''
            }: "${workerReply.trim() || 'Uploaded requested proof'}".\n\nReview here:\n${replyUrl}`,
          });
        }
      }

      onUpdated();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to submit clarification.');
    } finally {
      setIsSaving(false);
    }
  };

  // Admin / Secondary Admin: Approve & Clear Expense -> Notify worker
  const handleClearExpense = async () => {
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from('expenses')
        .update({
          review_status: 'approved',
          reviewed_by: reviewerName,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', expense.id);

      if (error) throw error;

      await supabase.from('notifications').insert({
        recipient_user_id: expense.user_id,
        title: `Expense Cleared: ${expense.receipt_code} (${formatINR(expense.amount)})`,
        message: `${reviewerName} verified your proofs and cleared ${expense.receipt_code} for settlement.`,
        type: 'expense_approved',
        related_expense_id: expense.id,
      });

      const replyUrl = buildExpenseReplyUrl(expense.id, 'chat');
      notifyExpenseWhatsApp({
        expenseId: expense.id,
        recipientUserIds: [expense.user_id],
        notifyRole: 'users',
        messageText: `Expense Cleared: ${expense.receipt_code} (${formatINR(
          expense.amount
        )}) was verified & approved by ${reviewerName} for settlement.\n\nView details:\n${replyUrl}`,
      });

      onUpdated();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to clear expense.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/90 backdrop-blur-md">
      <div className="w-full max-w-2xl fyn-blue-panel rounded-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 p-4 border-b border-slate-800">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Transaction Verification:</span>
              <span className="font-mono text-sky-400">{expense.receipt_code}</span>
              <span className="font-mono text-emerald-400">{formatINR(expense.amount)}</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              Submitted by <strong className="text-white">{submitterName}</strong> •{' '}
              {formatDate(expense.expense_date)} • {expense.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs">
              {errorMsg}
            </div>
          )}

          {sentWhatsAppInfo && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
              <div className="text-xs font-semibold text-emerald-300">
                ✓ In-app notification sent to {submitterName}.
              </div>
              {waAutoStatus && (
                <div
                  className={`text-[11px] font-medium ${
                    waAutoStatus.sent ? 'text-emerald-200' : 'text-amber-300'
                  }`}
                >
                  {waAutoStatus.sent ? '✓ ' : '⚠ '}
                  {waAutoStatus.note}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {(() => {
                  const targetDigits = normalizeWhatsAppDigits(expense.user?.phone || '');
                  const phoneParam = targetDigits.length >= 10 ? `phone=${targetDigits}&` : '';
                  const mobileHref = targetDigits.length >= 10
                    ? `https://wa.me/${targetDigits}?text=${encodeURIComponent(sentWhatsAppInfo)}`
                    : `https://wa.me/?text=${encodeURIComponent(sentWhatsAppInfo)}`;
                  const webHref = `https://web.whatsapp.com/send?${phoneParam}text=${encodeURIComponent(sentWhatsAppInfo)}`;
                  return (
                    <>
                      <a
                        href={webHref}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Open in WhatsApp Web
                      </a>
                      <a
                        href={mobileHref}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        App / Mobile
                      </a>
                    </>
                  );
                })()}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-black border border-slate-700 text-xs text-slate-200"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* Current Admin Note / Worker Reply History */}
          {expense.review_note && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1">
              <div className="font-bold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Admin Query ({expense.reviewed_by || 'Reviewer'}):</span>
              </div>
              <p className="text-white leading-relaxed">{expense.review_note}</p>
            </div>
          )}

          {expense.worker_reply && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs space-y-1">
              <div className="font-bold text-sky-300 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Worker Reply ({submitterName}):</span>
              </div>
              <p className="text-white leading-relaxed">{expense.worker_reply}</p>
            </div>
          )}

          {/* Existing Scrollable Screenshots */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Images className="w-3.5 h-3.5 text-sky-400" />
              <span>Attached Receipts ({existingAttachments.length})</span>
            </div>
            {existingAttachments.length === 0 ? (
              <p className="text-xs text-slate-500 italic">No receipt photos uploaded yet.</p>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {existingAttachments.map((att, i) => {
                  const src = resolveAttachmentImageSrc(att, driveCache);
                  return (
                    <div
                      key={i}
                      className="w-24 h-28 rounded-xl border border-slate-800 bg-black overflow-hidden shrink-0 flex items-center justify-center relative"
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={`Existing #${i + 1}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-400">Drive #{i + 1}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Worker Reply & Proof Upload Section */}
          {(isOwner || expense.review_status === 'disapproved') && (
            <div className="p-3.5 rounded-xl bg-black/70 border border-slate-800 space-y-3">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                <span>Reply &amp; Upload Additional Proofs</span>
              </div>
              <textarea
                rows={2}
                placeholder="Explain the expense or describe the uploaded proof..."
                value={workerReply}
                onChange={(e) => setWorkerReply(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleFilesAdded}
                className="hidden"
              />
              {newFiles.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {newFiles.map((item, idx) => (
                    <div
                      key={idx}
                      className="relative w-20 h-24 rounded-lg overflow-hidden border border-sky-400/50 shrink-0"
                    >
                      <img src={item.preview} alt="New proof" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeNewFile(idx)}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/80 text-white flex items-center justify-center"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-sky-400 text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Add Proof Photo(s)
                </button>
                <button
                  type="button"
                  onClick={handleWorkerSubmitReply}
                  disabled={isSaving}
                  className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isSaving ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Submit Reply &amp; Notify Admin
                </button>
              </div>
            </div>
          )}

          {/* Admin / Secondary Admin Disapprove or Approve Actions */}
          {canManageReimbursements && (
            <div className="p-3.5 rounded-xl bg-black/70 border border-slate-800 space-y-3">
              <div className="text-xs font-bold text-white">
                Admin / Secondary Admin Review Action
              </div>
              <textarea
                rows={2}
                placeholder="Reason for disapproval or missing proof needed (sent to worker)..."
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDisapprove}
                  disabled={isSaving}
                  className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-600 border border-rose-500/40 text-rose-200 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Disapprove &amp; Request Proof
                </button>
                <button
                  type="button"
                  onClick={handleClearExpense}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve &amp; Notify Clearance
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
