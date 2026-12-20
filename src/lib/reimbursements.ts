// ==============================================================================
// SHARED REIMBURSEMENT WORKFLOW HELPERS (REVOKE / AUDIT REVERSAL)
// ==============================================================================

import { Expense, Reimbursement } from '../types';
import {
  supabase,
  triggerMarkReimbursedSheetRows,
  triggerUnmarkReimbursedSheetRows,
} from './supabase';

export interface RevokeVoucherParams {
  reimbursement: Reimbursement;
  linkedExpenses: Expense[];
  revokedByUserId: string;
  revokedByName: string;
  reason: string;
}

export async function revokeReimbursementVoucher({
  reimbursement,
  linkedExpenses,
  revokedByUserId,
  revokedByName,
  reason,
}: RevokeVoucherParams): Promise<{ restoredCount: number }> {
  const nowIso = new Date().toISOString();
  const cleanReason = reason.trim() || 'Revoked by Admin';

  // 1. Mark voucher as cancelled / revoked in History (never hard-delete so audit history stays intact)
  const { error: rmbErr } = await supabase
    .from('reimbursements')
    .update({
      status: 'cancelled',
      revoked_by_user_id: revokedByUserId,
      revoked_by_name: revokedByName,
      revoked_at: nowIso,
      revoke_reason: cleanReason,
      updated_at: nowIso,
    })
    .eq('id', reimbursement.id);

  if (rmbErr) {
    throw new Error(rmbErr.message || 'Failed to revoke reimbursement voucher.');
  }

  // 2. Restore linked expenses back to unpaid/partial & approved ready to settle
  const allocById = new Map<string, number>();
  for (const alloc of reimbursement.allocations || []) {
    if (alloc.expense_id) {
      allocById.set(alloc.expense_id, Number(alloc.allocated_amount || 0));
    }
  }

  const clearCodes: string[] = [];
  const partialCodes: string[] = [];

  for (const exp of linkedExpenses) {
    const allocatedHere = allocById.get(exp.id) ?? Number(exp.reimbursed_amount || exp.amount || 0);
    const currentPaid = Number(exp.reimbursed_amount || exp.amount || 0);
    const nextPaid = Math.max(0, Number((currentPaid - allocatedHere).toFixed(2)));
    const nextStatus = nextPaid > 0.01 ? 'partial' : 'unpaid';

    const { error: expErr } = await supabase
      .from('expenses')
      .update({
        reimbursed_amount: nextPaid,
        reimbursement_status: nextStatus,
        reimbursement_id: nextPaid > 0.01 ? exp.reimbursement_id : null,
        updated_at: nowIso,
      })
      .eq('id', exp.id);

    if (expErr) {
      console.warn(`Failed restoring expense ${exp.receipt_code}:`, expErr);
    } else if (nextStatus === 'partial') {
      partialCodes.push(exp.receipt_code);
    } else {
      clearCodes.push(exp.receipt_code);
    }
  }

  // 3. Remove green shading from Google Sheet rows (or revert to amber if still partial)
  if (reimbursement.company_id) {
    if (clearCodes.length > 0) {
      await triggerUnmarkReimbursedSheetRows(reimbursement.company_id, clearCodes).catch((e) =>
        console.warn('Sheet unmark warning:', e)
      );
    }
    if (partialCodes.length > 0) {
      await triggerMarkReimbursedSheetRows(reimbursement.company_id, [], partialCodes).catch((e) =>
        console.warn('Sheet partial remark warning:', e)
      );
    }
  }

  // 4. Notify recipient if linked to a user
  if (reimbursement.recipient_user_id) {
    await supabase
      .from('notifications')
      .insert({
        recipient_user_id: reimbursement.recipient_user_id,
        title: `Payout Revoked: ${reimbursement.voucher_code}`,
        message: `${revokedByName} revoked voucher ${reimbursement.voucher_code} (Rs. ${Number(
          reimbursement.total_amount
        ).toFixed(2)}). Reason: ${cleanReason}. Linked bills are restored for fresh settlement.`,
        type: 'reimbursement_revoked',
        related_reimbursement_id: reimbursement.id,
      })
      .then(() => {});
  }

  return { restoredCount: clearCodes.length + partialCodes.length };
}
