// ==============================================================================
// RECEIPT PREVIEW MODAL (Google Drive Service-Account Loader + Scrollable Gallery)
// Supports single & multi-screenshot expenses with scrollable filmstrip & zoom
// ==============================================================================

import React, { useState, useEffect, useMemo } from 'react';
import { Expense, ReceiptAttachment } from '../../types';
import { resolveAttachmentImageSrc, useDriveImages } from '../../lib/driveImages';
import { formatDate, formatINR } from '../../lib/utils';
import {
  X,
  ExternalLink,
  Download,
  Images,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RefreshCw,
} from 'lucide-react';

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
  const [isZoomed, setIsZoomed] = useState<boolean>(false);

  useEffect(() => {
    setActiveIndex(0);
    setFailedSrcs({});
    setIsZoomed(false);
  }, [expense?.id]);

  const attachments: ReceiptAttachment[] = useMemo(() => {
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
    () => attachments.map((a) => a.drive_file_id || '').filter(Boolean),
    [attachments]
  );
  const { images: driveCache, isLoading: isLoadingDrive } = useDriveImages(driveIds);

  if (!expense) return null;

  const activeAttachment = attachments[activeIndex] || attachments[0];
  const displayUrl = activeAttachment
    ? resolveAttachmentImageSrc(activeAttachment, driveCache, failedSrcs)
    : '';
  const activeDriveUrl = activeAttachment?.drive_file_url || expense.drive_file_url;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/90 backdrop-blur-md">
      <div className="relative w-full max-w-3xl fyn-blue-panel rounded-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 p-3.5 sm:p-4 border-b border-slate-800">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Receipt:</span>
              <span className="font-mono text-sky-400">{expense.receipt_code}</span>
              <span className="font-mono text-emerald-400 text-xs sm:text-sm">
                {formatINR(expense.amount)}
              </span>
              {attachments.length > 1 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold fyn-pill-active">
                  <Images className="w-3 h-3" />
                  {attachments.length} Photos
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {expense.merchant_or_payee || expense.description} • {formatDate(expense.expense_date)}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {displayUrl && (
              <button
                type="button"
                onClick={() => setIsZoomed((z) => !z)}
                className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-300 hover:text-white hover:border-sky-400 transition-colors"
                title={isZoomed ? 'Fit to screen' : 'Zoom in'}
              >
                {isZoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Thumbnail Filmstrip for Multi-Screenshot Expenses */}
        {attachments.length > 1 && (
          <div className="px-3 sm:px-4 py-2.5 bg-black/80 border-b border-slate-800 flex items-center gap-2 overflow-x-auto">
            {attachments.map((att, idx) => {
              const thumbSrc = resolveAttachmentImageSrc(att, driveCache, failedSrcs);
              return (
                <button
                  key={`${att.path || att.drive_file_id || idx}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  className={`relative rounded-xl p-1 transition-all shrink-0 flex items-center gap-2 border ${
                    idx === activeIndex
                      ? 'fyn-pill-active'
                      : 'bg-slate-900 border-slate-800 hover:border-slate-600 text-slate-300'
                  }`}
                >
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={`Thumb #${idx + 1}`}
                      className="w-9 h-11 object-cover rounded-lg border border-slate-700"
                    />
                  ) : (
                    <div className="w-9 h-11 rounded-lg bg-slate-800 flex items-center justify-center text-[10px] font-mono text-sky-400">
                      #{idx + 1}
                    </div>
                  )}
                  <span className="text-xs font-semibold pr-1.5">Photo #{idx + 1}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Scrollable Main Image Display */}
        <div className="flex-1 overflow-auto p-3 sm:p-5 bg-black keep-dark flex items-center justify-center min-h-[300px]">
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
              onClick={() => setIsZoomed((z) => !z)}
              className={
                isZoomed
                  ? 'max-w-none w-auto max-h-none cursor-zoom-out rounded-lg shadow-2xl'
                  : 'max-w-full max-h-[64vh] object-contain cursor-zoom-in rounded-lg shadow-2xl'
              }
            />
          ) : isLoadingDrive ? (
            <div className="text-center p-8 space-y-3">
              <RefreshCw className="w-7 h-7 text-sky-400 animate-spin mx-auto" />
              <p className="text-xs text-slate-300 font-medium">
                Loading full resolution receipt from Google Drive...
              </p>
            </div>
          ) : activeDriveUrl ? (
            <div className="text-center p-8 space-y-3">
              <p className="text-sm text-white font-medium">
                Receipt archived safely in Google Drive
              </p>
              <a
                href={activeDriveUrl}
                target="_blank"
                rel="noreferrer"
                className="fyn-btn-primary inline-flex items-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold"
              >
                <ExternalLink className="w-4 h-4" />
                Open Full Resolution in Google Drive
              </a>
            </div>
          ) : (
            <div className="text-center p-8 text-slate-400">
              <p className="text-sm">No image available for this expense.</p>
              <p className="text-xs mt-1">Logged as Cash / Manual entry without attachment.</p>
            </div>
          )}
        </div>

        {/* Footer Actions + Prev/Next */}
        <div className="p-3.5 sm:p-4 border-t border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            {attachments.length > 1 && (
              <div className="flex items-center gap-1 mr-2">
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((activeIndex - 1 + attachments.length) % attachments.length)
                  }
                  className="p-1.5 rounded-lg bg-black border border-slate-800 text-white hover:border-sky-400"
                  aria-label="Previous screenshot"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveIndex((activeIndex + 1) % attachments.length)}
                  className="p-1.5 rounded-lg bg-black border border-slate-800 text-white hover:border-sky-400"
                  aria-label="Next screenshot"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
            {activeAttachment?.drive_file_id || expense.drive_file_id ? (
              <span className="text-emerald-400 font-medium">
                ✓ Google Drive{' '}
                {attachments.length > 1 ? `(${activeIndex + 1}/${attachments.length})` : ''}
              </span>
            ) : (
              <span>Synced storage preview</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeDriveUrl && (
              <a
                href={activeDriveUrl}
                target="_blank"
                rel="noreferrer"
                className="fyn-btn-primary py-2 px-3 rounded-xl font-semibold flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Drive
              </a>
            )}
            {displayUrl && (
              <a
                href={displayUrl}
                download={`${expense.receipt_code}${attachments.length > 1 ? `_${activeIndex + 1}` : ''}.jpg`}
                className="py-2 px-3 rounded-xl bg-black border border-slate-800 hover:border-sky-400 text-white font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                Download
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
