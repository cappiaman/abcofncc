// ==============================================================================
// EDIT TRANSACTION / VOUCHER REFERENCE NUMBER MODAL (Admin / edit_doc_refs)
// Lets Admin update voucher_code, sequential doc_number, and Bank UTR reference
// ==============================================================================

import React, { useEffect, useState } from 'react';
import { Hash, RefreshCw, Save, X } from 'lucide-react';
import { Reimbursement } from '../../types';
import { supabase } from '../../lib/supabase';

interface EditVoucherRefModalProps {
  reimbursement: Reimbursement | null;
  onClose: () => void;
  onSaved: () => void;
}

export const EditVoucherRefModal: React.FC<EditVoucherRefModalProps> = ({
  reimbursement,
  onClose,
  onSaved,
}) => {
  const [voucherCode, setVoucherCode] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!reimbursement) return;
    setVoucherCode(reimbursement.voucher_code || '');
    setDocNumber(reimbursement.doc_number || '');
    setPaymentRef(reimbursement.payment_reference || '');
    setError(null);
  }, [reimbursement]);

  if (!reimbursement) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voucherCode.trim()) {
      setError('Voucher Reference Code cannot be empty.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const { error: updErr } = await supabase
        .from('reimbursements')
        .update({
          voucher_code: voucherCode.trim(),
          doc_number: docNumber.trim(),
          payment_reference: paymentRef.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', reimbursement.id);
      if (updErr) throw updErr;
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update transaction reference.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-900/70 flex items-center justify-between">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Hash className="w-4 h-4 text-sky-400" />
            <span>Edit Reference Numbers</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3 text-xs">
          <div>
            <label className="block text-slate-400 font-medium mb-1">
              Voucher Code (CA Log Reference)
            </label>
            <input
              type="text"
              value={voucherCode}
              onChange={(e) => setVoucherCode(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">
              Sequential Document Number (e.g. PAY/CO1/2026-27/0001)
            </label>
            <input
              type="text"
              value={docNumber}
              onChange={(e) => setDocNumber(e.target.value)}
              placeholder="PAY/CO1/2026-27/0001"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-sky-300 font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">
              Bank UTR / Transaction Reference Number
            </label>
            <input
              type="text"
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder="UTR / IMPS / UPI Reference"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="fyn-btn-primary px-4 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save References</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
