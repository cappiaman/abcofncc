// ==============================================================================
// IN-APP EXPENSE CHAT & UNIFIED PROOF THREAD
// Replaces external WhatsApp back-and-forth: messages + proof photos stay inside
// ONE thread AND any uploaded photos automatically attach & sync to Google Drive!
// ==============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  MessageCircle,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEFAULT_COMPANIES,
  Expense,
  ExpenseMessage,
  ReceiptAttachment,
} from '../../types';
import { compressReceiptImage } from '../../lib/imageCompression';
import { resolveAttachmentImageSrc, useDriveImages } from '../../lib/driveImages';
import { supabase, triggerExpenseSync, uploadReceiptFile } from '../../lib/supabase';
import { buildExpenseReplyUrl, notifyExpenseWhatsApp } from '../../lib/comms';
import { formatDate, formatINR } from '../../lib/utils';

interface ExpenseChatModalProps {
  expense: Expense | null;
  onClose: () => void;
  onUpdated: () => void;
}

export const ExpenseChatModal: React.FC<ExpenseChatModalProps> = ({
  expense,
  onClose,
  onUpdated,
}) => {
  const { user, profile, canManageReimbursements } = useAuth();
  const [messages, setMessages] = useState<ExpenseMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [messageInput, setMessageInput] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const loadMessages = async () => {
    if (!expense?.id) return;
    setIsLoading(true);
    try {
      const { data, error: fetchErr } = await supabase
        .from('expense_messages')
        .select('*')
        .eq('expense_id', expense.id)
        .order('created_at', { ascending: true });
      if (fetchErr) throw fetchErr;
      setMessages((data as ExpenseMessage[]) || []);
    } catch (err: any) {
      console.warn('Load expense chat warning:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!expense?.id) return;
    setError(null);
    setPendingFiles([]);
    setMessageInput('');
    loadMessages();

    const ch = supabase
      .channel(`expense-chat-${expense.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'expense_messages',
          filter: `expense_id=eq.${expense.id}`,
        },
        () => {
          loadMessages();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [expense?.id]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const allDriveFileIds = useMemo(() => {
    const ids: string[] = [];
    for (const msg of messages) {
      for (const att of msg.attachments || []) {
        if (att.drive_file_id) ids.push(att.drive_file_id);
      }
    }
    for (const att of expense?.receipt_attachments || []) {
      if (att.drive_file_id) ids.push(att.drive_file_id);
    }
    if (expense?.drive_file_id) ids.push(expense.drive_file_id);
    return ids;
  }, [messages, expense]);

  const { images: driveCache } = useDriveImages(allDriveFileIds);

  if (!expense) return null;

  const existingExpenseAttachments: ReceiptAttachment[] =
    Array.isArray(expense.receipt_attachments) && expense.receipt_attachments.length > 0
      ? expense.receipt_attachments
      : expense.receipt_image_path || expense.drive_file_id || expense.drive_file_url
      ? [
          {
            path: expense.receipt_image_path,
            drive_file_id: expense.drive_file_id,
            drive_file_url: expense.drive_file_url,
            name: expense.receipt_code,
          },
        ]
      : [];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || (!messageInput.trim() && pendingFiles.length === 0)) return;

    setIsSending(true);
    setError(null);
    try {
      const compCode =
        expense.company?.code ||
        DEFAULT_COMPANIES.find((c) => c.id === expense.company_id)?.code ||
        'CO1';

      const newChatAttachments: ReceiptAttachment[] = [];
      for (let i = 0; i < pendingFiles.length; i++) {
        const compressed = await compressReceiptImage(pendingFiles[i]);
        const stamp = Date.now().toString(36).slice(-4).toUpperCase();
        const fileNameBase = `${expense.receipt_code}_CHAT_${stamp}_${i + 1}`;
        const storagePath = await uploadReceiptFile(compressed, compCode, fileNameBase);
        newChatAttachments.push({
          path: storagePath,
          name: `${fileNameBase}.jpg`,
        });
      }

      // Unified Proof Sync: merge chat proofs onto the Expense itself + archive to Drive
      if (newChatAttachments.length > 0) {
        const merged = [...existingExpenseAttachments, ...newChatAttachments];
        const { error: expUpdErr } = await supabase
          .from('expenses')
          .update({
            receipt_attachments: merged,
            receipt_image_path: expense.receipt_image_path || newChatAttachments[0].path,
            updated_at: new Date().toISOString(),
          })
          .eq('id', expense.id);

        if (expUpdErr) throw expUpdErr;
        // Fire Drive & Sheet sync cleanly
        triggerExpenseSync(expense.id).catch((syncErr) =>
          console.warn('Chat proof Drive sync warning:', syncErr)
        );
      }

      const senderName = profile?.full_name || user.email || 'Team Member';
      const senderRole = profile?.role || 'member';
      const cleanMsg = messageInput.trim() || `Attached ${newChatAttachments.length} proof photo(s).`;

      const { error: msgErr } = await supabase.from('expense_messages').insert({
        expense_id: expense.id,
        sender_user_id: user.id,
        sender_name: senderName,
        sender_role: senderRole,
        message: cleanMsg,
        attachments: newChatAttachments,
      });

      if (msgErr) throw msgErr;

      // Notify counterparties in-app AND via free WhatsApp Cloud API with direct reply link
      const chatReplyUrl = buildExpenseReplyUrl(expense.id, 'chat');
      const photoNote =
        newChatAttachments.length > 0
          ? ` (+${newChatAttachments.length} proof photo${newChatAttachments.length > 1 ? 's' : ''})`
          : '';
      if (canManageReimbursements && expense.user_id && expense.user_id !== user.id) {
        await supabase.from('notifications').insert({
          recipient_user_id: expense.user_id,
          title: `New Chat Message: ${expense.receipt_code}`,
          message: `${senderName}: ${cleanMsg}`,
          type: 'expense_chat',
          related_expense_id: expense.id,
        });
        notifyExpenseWhatsApp({
          expenseId: expense.id,
          recipientUserIds: [expense.user_id],
          notifyRole: 'users',
          messageText: `New message on ${expense.receipt_code} (${formatINR(
            expense.amount
          )})${photoNote}\n${senderName}: ${cleanMsg}\n\nTap to reply / upload proof:\n${chatReplyUrl}`,
        });
      } else {
        const { data: reviewers } = await supabase
          .from('profiles')
          .select('id')
          .eq('status', 'approved')
          .in('role', ['admin', 'secondary_admin']);
        const targets = (reviewers || [])
          .map((r: any) => r.id as string)
          .filter((id) => id && id !== user.id);
        if (targets.length > 0) {
          await supabase.from('notifications').insert(
            targets.map((rid) => ({
              recipient_user_id: rid,
              title: `Expense Chat: ${expense.receipt_code} (${senderName})`,
              message: `${senderName}: ${cleanMsg}`,
              type: 'expense_chat',
              related_expense_id: expense.id,
            }))
          );
          notifyExpenseWhatsApp({
            expenseId: expense.id,
            notifyRole: 'reviewers',
            messageText: `Expense reply on ${expense.receipt_code} (${formatINR(
              expense.amount
            )})${photoNote}\n${senderName}: ${cleanMsg}\n\nOpen chat:\n${chatReplyUrl}`,
          });
        }
      }

      setMessageInput('');
      setPendingFiles([]);
      await loadMessages();
      onUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl h-[85vh] max-h-[760px] bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-900/80 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <MessageCircle className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="font-mono text-xs font-bold text-sky-400">
                {expense.receipt_code}
              </span>
              <span className="text-xs font-bold text-emerald-400 font-mono">
                {formatINR(expense.amount)}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                Unified Proof &amp; Chat Thread
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {expense.merchant_or_payee} • {formatDate(expense.expense_date)} •{' '}
              {existingExpenseAttachments.length} proof file(s) linked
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

        {/* Attached Expense Proofs Quick Strip */}
        {existingExpenseAttachments.length > 0 && (
          <div className="px-4 py-2 border-b border-slate-800/80 bg-black/50 flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[10px] font-semibold text-slate-400 shrink-0 flex items-center gap-1">
              <Paperclip className="w-3 h-3 text-sky-400" /> Proofs on Bill:
            </span>
            {existingExpenseAttachments.map((att, idx) => {
              const src = resolveAttachmentImageSrc(att, driveCache, failedSrcs);
              return (
                <a
                  key={`${att.path || att.drive_file_id || idx}`}
                  href={att.drive_file_url || src || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:border-sky-400 text-[10px] text-slate-200 shrink-0"
                >
                  {src && (
                    <img
                      src={src}
                      alt={`Bill proof ${idx + 1}`}
                      onError={() => setFailedSrcs((p) => ({ ...p, [src]: true }))}
                      className="w-5 h-5 rounded object-cover"
                    />
                  )}
                  <span>#{idx + 1}</span>
                  <ExternalLink className="w-2.5 h-2.5 text-sky-400" />
                </a>
              );
            })}
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {expense.review_note && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              <strong>Admin Query:</strong> {expense.review_note}
            </div>
          )}

          {isLoading ? (
            <div className="py-12 text-center text-xs text-slate-400">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-400 mx-auto mb-2" />
              Loading conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="py-12 text-center space-y-2 max-w-sm mx-auto">
              <MessageCircle className="w-8 h-8 text-slate-600 mx-auto" />
              <div className="text-xs font-semibold text-slate-300">
                No messages on {expense.receipt_code} yet
              </div>
              <p className="text-[11px] text-slate-500">
                Discuss missing bills, loading charges, or upload proof photos directly below. All
                chat photos automatically sync to Google Drive &amp; attach to this expense!
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = user?.id === msg.sender_user_id;
              const isReviewer =
                msg.sender_role === 'admin' || msg.sender_role === 'secondary_admin';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 border ${
                      isMine
                        ? 'bg-sky-600/20 border-sky-500/40 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[10px]">
                      <span className="font-bold text-sky-300 flex items-center gap-1">
                        {isReviewer && <ShieldCheck className="w-3 h-3 text-emerald-400" />}
                        {msg.sender_name}
                      </span>
                      <span className="text-slate-500">
                        {new Date(msg.created_at).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {msg.message && (
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.message}</p>
                    )}

                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.attachments.map((att, idx) => {
                          const src = resolveAttachmentImageSrc(att, driveCache, failedSrcs);
                          return (
                            <div
                              key={`${att.path || att.drive_file_id || idx}`}
                              className="rounded-xl overflow-hidden border border-slate-700 bg-black p-1 space-y-1 max-w-[180px]"
                            >
                              {src ? (
                                <img
                                  src={src}
                                  alt={att.name || `Proof ${idx + 1}`}
                                  onError={() =>
                                    setFailedSrcs((prev) => ({ ...prev, [src]: true }))
                                  }
                                  className="w-40 h-28 object-cover rounded-lg"
                                />
                              ) : (
                                <div className="w-36 h-20 flex items-center justify-center text-[10px] text-slate-400">
                                  Saved in Drive
                                </div>
                              )}
                              <div className="flex items-center justify-between text-[10px] px-1">
                                <span className="text-emerald-400 inline-flex items-center gap-0.5">
                                  <CheckCircle2 className="w-2.5 h-2.5" /> Synced to Bill
                                </span>
                                {att.drive_file_url && (
                                  <a
                                    href={att.drive_file_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-sky-400 hover:underline inline-flex items-center gap-0.5"
                                  >
                                    Drive <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Pending Uploads Preview */}
        {pendingFiles.length > 0 && (
          <div className="px-4 py-2 border-t border-slate-800 bg-black/60 flex items-center gap-2 overflow-x-auto text-[11px] shrink-0">
            <span className="text-sky-300 font-semibold shrink-0">
              {pendingFiles.length} file(s) ready to attach to bill:
            </span>
            {pendingFiles.map((f, i) => (
              <span
                key={`${f.name}-${i}`}
                className="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 inline-flex items-center gap-1 shrink-0"
              >
                <span className="truncate max-w-[120px]">{f.name}</span>
                <button
                  type="button"
                  onClick={() => setPendingFiles((prev) => prev.filter((_, idx) => idx !== i))}
                  className="text-rose-400"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {error && (
          <div className="mx-4 mb-2 p-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="p-3 border-t border-slate-800 bg-slate-900/70 flex items-center gap-2 shrink-0"
        >
          <label
            title="Attach Bill / Payment Screenshot (Auto-saves to Expense & Drive)"
            className="p-2.5 rounded-xl bg-black border border-slate-800 hover:border-sky-400 text-sky-400 cursor-pointer shrink-0"
          >
            <Camera className="w-4 h-4" />
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                if (e.target.files) {
                  setPendingFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                }
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>

          <input
            type="text"
            value={messageInput}
            onChange={(e) => setMessageInput(e.target.value)}
            placeholder="Message about this expense or attach proof photo..."
            className="flex-1 bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
          />

          <button
            type="submit"
            disabled={isSending || (!messageInput.trim() && pendingFiles.length === 0)}
            className="fyn-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
          >
            {isSending ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};
