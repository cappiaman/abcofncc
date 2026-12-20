// ==============================================================================
// REVOKE REIMBURSEMENT VOUCHER MODAL (Marks Cancelled in History & Restores Bills)
// ==============================================================================

import React, { useState } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Expense, Reimbursement } from '../../types';
import { revokeReimbursementVoucher } from '../../lib/reimbursements';
import { formatINR } from '../../lib/utils';

interface RevokeVoucherModalProps {
  reimbursement: Reimbursement | null;
  linkedExpenses: Expense[];
  onClose: () => void;
  onRevoked: () => void;
}

export const RevokeVoucherModal: React.FC<RevokeVoucherModalProps> = ({
  reimbursement,
  linkedExpenses,
  onClose,
  onRevoked,
}) => {
  const { user, profile } = useAuth();
  const [reason, setReason] = useState('');
  const [isRevoking, setIsRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!reimbursement) return null;

  const handleConfirmRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!reason.trim()) {
      setError('Please enter a revoke reason (e.g. Test entry / Duplicate payout / Wrong UTR).');
      return;
    }

    setError(null);
    setIsRevoking(true);
    try {
      await revokeReimbursementVoucher({
        reimbursement,
        linkedExpenses,
        revokedByUserId: user.id,
        revokedByName: profile?.full_name || user.email || 'Admin',
        reason: reason.trim(),
      });
      setReason('');
      onRevoked();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke voucher.');
    } finally {
      setIsRevoking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-950 border border-rose-500/40 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-rose-500/10">
          <div className="flex items-center gap-2 text-rose-300 text-sm font-bold">
            <RotateCcw className="w-4 h-4" />
            <span>Revoke Voucher {reimbursement.voucher_code}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirmRevoke} className="p-4 space-y-3.5 text-xs">
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">
                Reversing {formatINR(reimbursement.total_amount)} to {reimbursement.recipient_name}
              </div>
              <p className="text-[11px] text-amber-200/80">
                This keeps <strong>{reimbursement.voucher_code}</strong> permanently marked as{' '}
                <strong>REVOKED</strong> in Reimbursement History, restores {linkedExpenses.length}{' '}
                linked bill(s) back to unpaid/approved, and clears green shading in Google Sheets.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-semibold mb-1">
              Revoke Reason (Shown in History &amp; CA Audit Log)
            </label>
            <input
              type="text"
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Test entry reversal, wrong UTR ref, or duplicate payout"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white focus:border-rose-500 outline-none"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isRevoking}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {isRevoking ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>{isRevoking ? 'Revoking...' : 'Confirm Revoke & Restore Bills'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
