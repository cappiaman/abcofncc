// ==============================================================================
// RECEIPT PREVIEW MODAL (Supports Single & Multi-Screenshot Expenses)
// ==============================================================================

import React, { useState, useEffect } from 'react';
import { Expense, ReceiptAttachment } from '../../types';
import { getReceiptImageUrl } from '../../lib/supabase';
import { X, ExternalLink, Download, Images } from 'lucide-react';

interface ReceiptPreviewModalProps {
  expense: Expense | null;
  onClose: () => void;
}

export const ReceiptPreviewModal: React.FC<ReceiptPreviewModalProps> = ({
  expense,
  onClose,
}) => {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setActiveIndex(0);
    setFailedSrcs({});
  }, [expense?.id]);

  if (!expense) return null;

  // Build normalized list of all screenshots attached to this expense
  const attachments: ReceiptAttachment[] =
    Array.isArray(expense.receipt_attachments) && expense.receipt_attachments.length > 0
      ? expense.receipt_attachments
      : expense.receipt_image_path || expense.drive_file_url
      ? [
          {
            path: expense.receipt_image_path,
            drive_file_id: expense.drive_file_id,
            drive_file_url: expense.drive_file_url,
            name: expense.receipt_code,
          },
        ]
      : [];

  const activeAttachment = attachments[activeIndex] || attachments[0];

  const storageImageUrl = activeAttachment?.path
    ? getReceiptImageUrl(activeAttachment.path)
    : '';
  const driveThumbUrl = activeAttachment?.drive_file_id
    ? `https://drive.google.com/thumbnail?id=${activeAttachment.drive_file_id}&sz=w1200`
    : '';

  const driveFailed = driveThumbUrl ? failedSrcs[driveThumbUrl] : true;
  const storageFailed = storageImageUrl ? failedSrcs[storageImageUrl] : true;
  const displayUrl =
    driveThumbUrl && !driveFailed
      ? driveThumbUrl
      : storageImageUrl && !storageFailed
      ? storageImageUrl
      : '';

  const activeDriveUrl = activeAttachment?.drive_file_url || expense.drive_file_url;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <span>Receipt:</span>
              <span className="font-mono text-sky-400">{expense.receipt_code}</span>
              {attachments.length > 1 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                  <Images className="w-3 h-3" />
                  {attachments.length} Screenshots
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {expense.merchant_or_payee || expense.description} • {expense.expense_date}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Multi-Screenshot Tabs */}
        {attachments.length > 1 && (
          <div className="px-4 py-2.5 bg-slate-950/70 border-b border-slate-800 flex items-center gap-2 overflow-x-auto">
            {attachments.map((att, idx) => (
              <button
                key={`${att.path || att.drive_file_id || idx}`}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all shrink-0 ${
                  idx === activeIndex
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Screenshot #{idx + 1}
              </button>
            ))}
          </div>
        )}

        {/* Image Display */}
        <div className="flex-1 overflow-auto p-4 bg-slate-950 flex items-center justify-center min-h-[300px]">
          {displayUrl ? (
            <img
              src={displayUrl}
              alt={`Receipt ${expense.receipt_code} #${activeIndex + 1}`}
              onError={() =>
                setFailedSrcs((prev) => ({
                  ...prev,
                  [displayUrl]: true,
                }))
              }
              className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-md"
            />
          ) : activeDriveUrl ? (
            <div className="text-center p-8 space-y-3">
              <p className="text-sm text-slate-300 font-medium">
                Receipt stored safely in Google Drive
              </p>
              <p className="text-xs text-slate-500">
                (Temporary Supabase cache cleaned to preserve free tier storage)
              </p>
              <a
                href={activeDriveUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                View Full Resolution in Google Drive
              </a>
            </div>
          ) : (
            <div className="text-center p-8 text-slate-500">
              <p className="text-sm">No image available for this expense.</p>
              <p className="text-xs mt-1">Logged as Cash / Manual entry without attachment.</p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-slate-400">
            {activeAttachment?.drive_file_id || expense.drive_file_id ? (
              <span className="text-emerald-400 font-medium">
                ✓ Archived in Company Drive Folder
                {attachments.length > 1 ? ` (${activeIndex + 1} of ${attachments.length})` : ''}
              </span>
            ) : (
              <span>Not uploaded to Drive yet</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeDriveUrl && (
              <a
                href={activeDriveUrl}
                target="_blank"
                rel="noreferrer"
                className="py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open {attachments.length > 1 ? `SS #${activeIndex + 1} ` : ''}in Google Drive
              </a>
            )}
            {displayUrl && (
              <a
                href={displayUrl}
                download={`${expense.receipt_code}${attachments.length > 1 ? `_${activeIndex + 1}` : ''}.jpg`}
                target="_blank"
                rel="noreferrer"
                className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
