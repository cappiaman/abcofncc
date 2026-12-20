// ==============================================================================
// SWIPEABLE NOTIFICATION ITEM (Touch Swipe + Mouse Drag to Clear)
// Slide left or right past threshold to dismiss & delete from Supabase cleanly
// ==============================================================================

import React, { useRef, useState } from 'react';
import { FileDown, Trash2, X } from 'lucide-react';
import { AppNotification } from '../../types';

interface SwipeableNotificationItemProps {
  notification: AppNotification;
  onMarkRead?: (id: string) => void;
  onClear?: (id: string) => void;
  onOpenReimbursement?: (reimbursementId?: string | null) => void;
  onOpenExpense?: (expenseId?: string | null, notifType?: string) => void;
  onClosePopover: () => void;
}

const DISMISS_THRESHOLD = 82;

export const SwipeableNotificationItem: React.FC<SwipeableNotificationItemProps> = ({
  notification: n,
  onMarkRead,
  onClear,
  onOpenReimbursement,
  onOpenExpense,
  onClosePopover,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const isHorizontalLockRef = useRef<boolean | null>(null);

  const triggerDismiss = (direction: -1 | 1 = -1) => {
    if (isDismissing) return;
    setIsDismissing(true);
    setOffsetX(direction * 340);
    setTimeout(() => {
      onClear?.(n.id);
    }, 200);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('a')) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    isHorizontalLockRef.current = null;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || startXRef.current === null || startYRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (isHorizontalLockRef.current === null) {
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        isHorizontalLockRef.current = Math.abs(dx) > Math.abs(dy);
      } else {
        return;
      }
    }

    if (!isHorizontalLockRef.current) return;
    setOffsetX(dx);
  };

  const handlePointerEnd = () => {
    if (!isDragging) return;
    setIsDragging(false);
    const dx = offsetX;
    startXRef.current = null;
    startYRef.current = null;
    isHorizontalLockRef.current = null;

    if (Math.abs(dx) >= DISMISS_THRESHOLD) {
      triggerDismiss(dx < 0 ? -1 : 1);
    } else {
      setOffsetX(0);
    }
  };

  const absX = Math.abs(offsetX);
  const clearProgress = Math.min(1, absX / DISMISS_THRESHOLD);

  return (
    <div
      className={`relative rounded-xl overflow-hidden transition-all duration-200 ${
        isDismissing ? 'max-h-0 opacity-0 my-0' : 'max-h-48 opacity-100'
      }`}
    >
      {/* Revealed Slide-to-Clear Backdrop */}
      <div
        className={`absolute inset-0 flex items-center justify-between px-3.5 text-rose-100 text-[11px] font-bold transition-colors ${
          clearProgress >= 1 ? 'bg-rose-600' : 'bg-rose-500/80'
        }`}
        style={{ opacity: absX > 4 ? Math.max(0.25, clearProgress) : 0 }}
      >
        <span className="inline-flex items-center gap-1">
          <Trash2 className="w-3.5 h-3.5" />
          Clear
        </span>
        <span className="inline-flex items-center gap-1">
          Clear
          <Trash2 className="w-3.5 h-3.5" />
        </span>
      </div>

      {/* Draggable Foreground Card */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: isDragging ? 'none' : 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
          touchAction: 'pan-y',
        }}
        className={`relative p-2.5 rounded-xl border text-xs select-none cursor-grab active:cursor-grabbing ${
          n.is_read
            ? 'bg-slate-950 border-slate-800 text-slate-400'
            : 'bg-slate-900 border-sky-400/40 text-white'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="font-semibold text-white leading-snug">{n.title}</div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!n.is_read && onMarkRead && (
              <button
                type="button"
                onClick={() => onMarkRead(n.id)}
                className="text-[10px] text-sky-400 hover:underline"
              >
                Mark read
              </button>
            )}
            {onClear && (
              <button
                type="button"
                onClick={() => triggerDismiss(-1)}
                title="Clear notification (or slide left/right)"
                aria-label="Clear notification"
                className="p-0.5 rounded text-slate-500 hover:text-rose-400 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">{n.message}</p>

        <div className="flex items-center justify-between gap-2 mt-2 text-[10px] text-slate-500">
          <span>{new Date(n.created_at).toLocaleString('en-IN')}</span>
          {n.related_reimbursement_id && onOpenReimbursement && (
            <button
              type="button"
              onClick={() => {
                if (!n.is_read) onMarkRead?.(n.id);
                onClosePopover();
                onOpenReimbursement(n.related_reimbursement_id);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg fyn-pill-active text-[10px] font-semibold"
            >
              <FileDown className="w-3 h-3" />
              CA PDF / Slip
            </button>
          )}
          {n.related_expense_id && onOpenExpense && (
            <button
              type="button"
              onClick={() => {
                if (!n.is_read) onMarkRead?.(n.id);
                onClosePopover();
                onOpenExpense(n.related_expense_id, n.type);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-semibold"
            >
              {n.type === 'expense_chat' ? 'Open Chat →' : 'Reply / Review →'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
