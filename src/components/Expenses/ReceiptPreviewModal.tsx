// ==============================================================================
// RECEIPT PREVIEW MODAL (Google Drive Service-Account Loader + Zoom/Pan/Rotate)
// Supports single & multi-screenshot expenses, standalone gallery mode (e.g.
// Reimbursements & payout slips), smooth zoom (100%–400%), drag-to-pan, mouse
// wheel zoom, rotate 90°, retry loading, and Google Drive /preview fallback.
// ==============================================================================

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Expense, ReceiptAttachment } from '../../types';
import {
  buildDriveEmbedUrl,
  resolveAttachmentImageSrc,
  useDriveImages,
} from '../../lib/driveImages';
import { smartCropImageUrl } from '../../lib/smartCrop';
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
  RotateCw,
  Maximize2,
  Crop,
  RefreshCw,
} from 'lucide-react';

interface ReceiptPreviewModalProps {
  expense?: Expense | null;
  gallery?: {
    title: string;
    subtitle: string;
    items: ReceiptAttachment[];
    index: number;
  } | null;
  onClose: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;

export const ReceiptPreviewModal: React.FC<ReceiptPreviewModalProps> = ({
  expense,
  gallery,
  onClose,
}) => {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isAutoCropped, setIsAutoCropped] = useState<boolean>(true);
  const [croppedMap, setCroppedMap] = useState<Record<string, string>>({});
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const didDragMoveRef = useRef<boolean>(false);

  const isOpen = Boolean(expense || gallery);
  const modalKey = gallery
    ? `gallery:${gallery.title}:${gallery.items.length}:${gallery.index}`
    : expense?.id || '';

  useEffect(() => {
    setActiveIndex(gallery ? gallery.index : 0);
    setFailedSrcs({});
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, [modalKey]);

  const attachments: ReceiptAttachment[] = useMemo(() => {
    if (gallery) return gallery.items || [];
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
  }, [expense, gallery]);

  const driveIds = useMemo(
    () => attachments.map((a) => a.drive_file_id || '').filter(Boolean),
    [attachments]
  );
  const { images: driveCache, isLoading: isLoadingDrive, retry: retryDrive } =
    useDriveImages(driveIds);

  const resetView = () => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  };

  const clampZoom = (next: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));

  const applyZoom = (next: number) => {
    const clamped = clampZoom(next);
    setZoom(clamped);
    if (clamped <= 1) {
      setPan({ x: 0, y: 0 });
    }
  };

  const switchToIndex = (idx: number) => {
    if (attachments.length === 0) return;
    const wrapped = (idx + attachments.length) % attachments.length;
    setActiveIndex(wrapped);
    resetView();
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && attachments.length > 1) switchToIndex(activeIndex - 1);
      else if (e.key === 'ArrowRight' && attachments.length > 1) switchToIndex(activeIndex + 1);
      else if (e.key === '+' || e.key === '=') applyZoom(zoom + ZOOM_STEP);
      else if (e.key === '-' || e.key === '_') applyZoom(zoom - ZOOM_STEP);
      else if (e.key === '0') resetView();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, activeIndex, attachments.length, zoom]);

  const activeAttachment = attachments[activeIndex] || attachments[0];
  const rawDisplayUrl = activeAttachment
    ? resolveAttachmentImageSrc(activeAttachment, driveCache, failedSrcs)
    : '';
  const displayUrl =
    isAutoCropped && rawDisplayUrl && croppedMap[rawDisplayUrl]
      ? croppedMap[rawDisplayUrl]
      : rawDisplayUrl;

  useEffect(() => {
    if (!isOpen || !isAutoCropped || !rawDisplayUrl || croppedMap[rawDisplayUrl]) return;
    if (!rawDisplayUrl.startsWith('data:') && !rawDisplayUrl.includes('supabase.co')) return;
    let cancelled = false;
    smartCropImageUrl(rawDisplayUrl, 1600).then((res) => {
      if (!cancelled && res) {
        setCroppedMap((prev) => ({ ...prev, [rawDisplayUrl]: res }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAutoCropped, rawDisplayUrl, croppedMap]);

  if (!isOpen) return null;
  const activeDriveId = activeAttachment?.drive_file_id || (!gallery ? expense?.drive_file_id : '');
  const activeDriveUrl =
    activeAttachment?.drive_file_url || (!gallery ? expense?.drive_file_url : '') || '';
  const activeEmbedUrl = !displayUrl && !isLoadingDrive && activeDriveId
    ? buildDriveEmbedUrl(activeDriveId)
    : '';

  const downloadFileBase = gallery
    ? gallery.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)
    : expense?.receipt_code || 'receipt';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1 || !displayUrl) return;
    setIsDragging(true);
    didDragMoveRef.current = false;
    dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didDragMoveRef.current = true;
    setPan({
      x: dragOriginRef.current.panX + dx,
      y: dragOriginRef.current.panY + dy,
    });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragOriginRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!displayUrl) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.35 : -0.35;
    applyZoom(Math.round((zoom + delta) * 100) / 100);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/90 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-4xl fyn-blue-panel rounded-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 p-3 sm:p-4 border-b border-slate-800">
          <div className="min-w-0">
            {gallery ? (
              <>
                <h3 className="text-sm sm:text-base font-bold text-white truncate flex items-center gap-2">
                  <span className="truncate">{gallery.title}</span>
                  {attachments.length > 1 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold fyn-pill-active shrink-0">
                      <Images className="w-3 h-3" />
                      {attachments.length}
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 truncate">{gallery.subtitle}</p>
              </>
            ) : expense ? (
              <>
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
                  {expense.merchant_or_payee || expense.description} •{' '}
                  {formatDate(expense.expense_date)}
                </p>
              </>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Close preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Zoom & Rotate Toolbar */}
        {displayUrl && (
          <div className="px-3 sm:px-4 py-2 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyZoom(zoom - ZOOM_STEP)}
                disabled={zoom <= MIN_ZOOM}
                className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-200 hover:border-sky-400 disabled:opacity-40"
                title="Zoom out (-)"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="min-w-[46px] text-center font-mono text-sky-300 font-semibold">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => applyZoom(zoom + ZOOM_STEP)}
                disabled={zoom >= MAX_ZOOM}
                className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-200 hover:border-sky-400 disabled:opacity-40"
                title="Zoom in (+)"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-200 hover:border-sky-400"
                title="Rotate 90°"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsAutoCropped((c) => !c)}
                className={`px-2 py-1.5 rounded-lg border inline-flex items-center gap-1 transition-colors ${
                  isAutoCropped
                    ? 'fyn-pill-active text-sky-300'
                    : 'bg-black border-slate-800 text-slate-300 hover:border-sky-400'
                }`}
                title="Toggle automatic margin cropping (original in Drive is untouched)"
              >
                <Crop className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isAutoCropped ? 'Cropped' : 'Original'}</span>
              </button>
              <button
                type="button"
                onClick={resetView}
                className="px-2 py-1.5 rounded-lg bg-black border border-slate-800 text-slate-300 hover:border-sky-400 inline-flex items-center gap-1"
                title="Fit to screen (0)"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fit</span>
              </button>
            </div>
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              {zoom > 1 ? 'Drag to pan • Scroll to zoom' : 'Click or scroll to zoom in'}
            </span>
          </div>
        )}

        {/* Scrollable Thumbnail Filmstrip for Multi-Screenshot Expenses */}
        {attachments.length > 1 && (
          <div className="px-3 sm:px-4 py-2 bg-black/80 border-b border-slate-800 flex items-center gap-2 overflow-x-auto">
            {attachments.map((att, idx) => {
              const thumbSrc = resolveAttachmentImageSrc(att, driveCache, failedSrcs);
              return (
                <button
                  key={`${att.path || att.drive_file_id || idx}`}
                  type="button"
                  onClick={() => switchToIndex(idx)}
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
                  <span className="text-xs font-semibold pr-1.5">#{idx + 1}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Interactive Image Stage */}
        <div
          className={`flex-1 overflow-hidden p-3 sm:p-4 bg-black keep-dark flex items-center justify-center min-h-[300px] sm:min-h-[380px] relative select-none ${
            zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        >
          {displayUrl ? (
            <img
              src={displayUrl}
              alt={`Receipt ${downloadFileBase} #${activeIndex + 1}`}
              draggable={false}
              onError={() =>
                setFailedSrcs((prev) => ({
                  ...prev,
                  [displayUrl]: true,
                }))
              }
              onClick={() => {
                if (didDragMoveRef.current) return;
                applyZoom(zoom > 1 ? 1 : 2);
              }}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                transformOrigin: 'center center',
                transition: isDragging ? 'none' : 'transform 140ms ease-out',
              }}
              className={`max-w-full max-h-[60vh] object-contain rounded-lg shadow-2xl ${
                zoom <= 1 ? 'cursor-zoom-in' : ''
              }`}
            />
          ) : isLoadingDrive ? (
            <div className="text-center p-8 space-y-3">
              <RefreshCw className="w-7 h-7 text-sky-400 animate-spin mx-auto" />
              <p className="text-xs text-slate-300 font-medium">
                Loading full resolution receipt from Google Drive...
              </p>
            </div>
          ) : activeEmbedUrl ? (
            <iframe
              src={activeEmbedUrl}
              title={`Drive Preview ${downloadFileBase} #${activeIndex + 1}`}
              className="w-full h-[60vh] rounded-lg border border-slate-800 bg-slate-950"
              allow="autoplay"
            />
          ) : activeDriveUrl ? (
            <div className="text-center p-8 space-y-3">
              <p className="text-sm text-white font-medium">
                Preview unavailable — open in Google Drive.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {activeDriveId && (
                  <button
                    type="button"
                    onClick={() => {
                      setFailedSrcs({});
                      retryDrive([activeDriveId]);
                    }}
                    className="py-2 px-3 rounded-xl bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Preview
                  </button>
                )}
                <a
                  href={activeDriveUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="fyn-btn-primary inline-flex items-center gap-2 py-2 px-4 rounded-xl text-xs font-semibold"
                >
                  <ExternalLink className="w-4 h-4" />
                  Open in Google Drive
                </a>
              </div>
            </div>
          ) : (
            <div className="text-center p-8 text-slate-400">
              <p className="text-sm">No image available for this expense.</p>
              <p className="text-xs mt-1">Logged as Cash / Manual entry without attachment.</p>
            </div>
          )}
        </div>

        {/* Footer Actions + Prev/Next */}
        <div className="p-3 sm:p-4 border-t border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            {attachments.length > 1 && (
              <div className="flex items-center gap-1 mr-1">
                <button
                  type="button"
                  onClick={() => switchToIndex(activeIndex - 1)}
                  className="p-1.5 rounded-lg bg-black border border-slate-800 text-white hover:border-sky-400"
                  aria-label="Previous screenshot"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => switchToIndex(activeIndex + 1)}
                  className="p-1.5 rounded-lg bg-black border border-slate-800 text-white hover:border-sky-400"
                  aria-label="Next screenshot"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
            <span className="text-slate-300 font-medium">
              {attachments.length > 0
                ? `Photo ${activeIndex + 1} of ${attachments.length}`
                : 'No attachments'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeDriveId && !displayUrl && !isLoadingDrive && (
              <button
                type="button"
                onClick={() => {
                  setFailedSrcs({});
                  retryDrive([activeDriveId]);
                }}
                className="py-1.5 px-3 rounded-xl bg-black border border-slate-800 hover:border-sky-400 text-slate-200 font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            )}
            {activeDriveUrl && (
              <a
                href={activeDriveUrl}
                target="_blank"
                rel="noreferrer"
                className="fyn-btn-primary py-1.5 px-3 rounded-xl font-semibold flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Google Drive
              </a>
            )}
            {displayUrl && (
              <a
                href={displayUrl}
                download={`${downloadFileBase}${attachments.length > 1 ? `_${activeIndex + 1}` : ''}.jpg`}
                className="py-1.5 px-3 rounded-xl bg-black border border-slate-800 hover:border-sky-400 text-white font-semibold flex items-center gap-1.5 transition-colors"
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
