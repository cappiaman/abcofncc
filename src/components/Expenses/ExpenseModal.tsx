// ==============================================================================
// EXPENSE EDIT MODAL
// Allows updating expense fields (including Category & Sub-Category) and re-syncs
// to Google Sheets & Drive
// ==============================================================================

import React, { useState, useEffect } from 'react';
import {
  Expense,
  Company,
  Project,
  ExpenseCategoryConfig,
  DEFAULT_EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  PAID_FROM_SOURCES,
  CategoryType,
  PaymentMethod,
  PaidFromSource,
} from '../../types';
import { supabase, triggerExpenseSync } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { getExpenseProjectIds } from '../../lib/utils';
import { ProjectMultiSelect } from '../Projects/ProjectMultiSelect';
import { X, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';

interface ExpenseModalProps {
  expense: Expense | null;
  companies: Company[];
  projects?: Project[];
  categories?: ExpenseCategoryConfig[];
  onClose: () => void;
  onSaved: () => void;
}

export const ExpenseModal: React.FC<ExpenseModalProps> = ({
  expense,
  companies,
  projects = [],
  categories = DEFAULT_EXPENSE_CATEGORIES,
  onClose,
  onSaved,
}) => {
  const { hasPermission } = useAuth();
  const canEditRefs = hasPermission('edit_doc_refs');
  const [companyId, setCompanyId] = useState<string>('');
  const [receiptCode, setReceiptCode] = useState<string>('');
  const [docNumber, setDocNumber] = useState<string>('');
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [amount, setAmount] = useState<string>('');
  const [expenseDate, setExpenseDate] = useState<string>('');
  const [expenseTime, setExpenseTime] = useState<string>('12:00');
  const [category, setCategory] = useState<CategoryType>('Misc');
  const [subCategory, setSubCategory] = useState<string>('');
  const [paymentType, setPaymentType] = useState<PaymentMethod>('Cash');
  const [paidFrom, setPaidFrom] = useState<PaidFromSource>('Personal Account');
  const [merchantOrPayee, setMerchantOrPayee] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [paymentId, setPaymentId] = useState<string>('');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!expense) return;
    setCompanyId(expense.company_id);
    setReceiptCode(expense.receipt_code || '');
    setDocNumber(expense.doc_number || '');
    setProjectIds(getExpenseProjectIds(expense));
    setAmount(expense.amount.toString());
    setExpenseDate(expense.expense_date);
    setExpenseTime(expense.expense_time ? expense.expense_time.substring(0, 5) : '12:00');
    setCategory(expense.category);
    setSubCategory(expense.sub_category || '');
    setPaymentType(expense.payment_type);
    setPaidFrom(expense.paid_from);
    setMerchantOrPayee(expense.merchant_or_payee);
    setDescription(expense.description);
    setPaymentId(expense.payment_id);
    setErrorMsg(null);
  }, [expense]);

  if (!expense) return null;

  const activeCategories = (categories && categories.length > 0 ? categories : DEFAULT_EXPENSE_CATEGORIES)
    .filter((c) => c.is_active || c.name === category);
  const categoryNames = Array.from(
    new Set([
      ...activeCategories.map((c) => c.name),
      ...(category ? [category] : []),
    ])
  );
  const selectedCategoryObj = activeCategories.find((c) => c.name === category);
  const availableSubCategories = Array.from(
    new Set([
      ...(selectedCategoryObj?.sub_categories || []),
      ...(subCategory ? [subCategory] : []),
    ])
  );

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMsg('Please enter a valid amount.');
      return;
    }

    setIsSaving(true);
    const oldCompanyId = expense.company_id;

    try {
      const expenseTimestamp = `${expenseDate}T${expenseTime || '12:00'}:00Z`;

      const { error: updateError } = await supabase
        .from('expenses')
        .update({
          ...(canEditRefs && receiptCode.trim()
            ? { receipt_code: receiptCode.trim(), doc_number: docNumber.trim() }
            : {}),
          company_id: companyId,
          project_id: projectIds[0] || null,
          project_ids: projectIds,
          amount: numAmount,
          expense_date: expenseDate,
          expense_time: expenseTime || '12:00:00',
          expense_timestamp: expenseTimestamp,
          category,
          sub_category: subCategory.trim(),
          payment_type: paymentType,
          paid_from: paidFrom,
          merchant_or_payee: merchantOrPayee.trim(),
          description: description.trim(),
          payment_id: paymentId.trim(),
          sync_status: 'pending',
          updated_at: new Date().toISOString(),
        })
        .eq('id', expense.id);

      if (updateError) {
        throw updateError;
      }

      // Re-trigger live sync to Google Sheets (and handle company change if necessary)
      triggerExpenseSync(expense.id, oldCompanyId);

      onSaved();
      onClose();
    } catch (err: any) {
      console.error('Failed to update expense:', err);
      setErrorMsg(err.message || 'Error updating expense.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 p-3.5 sm:p-4 border-b border-slate-800">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Edit Expense:</span>
              <span className="font-mono text-sky-400 truncate">{expense.receipt_code}</span>
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
              Updates automatically sync to the matching Google Sheet row
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="mx-3 sm:mx-4 mt-3 sm:mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleUpdate} className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            {/* Target Company & Project Selection */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Target Company *
              </label>
              <select
                required
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Assigned Projects (Optional)
              </label>
              <ProjectMultiSelect
                projects={projects}
                selectedIds={projectIds}
                onChange={setProjectIds}
                companies={companies}
                activeCompanyId={companyId}
                compact
              />
            </div>

            {/* Amount */}
            <div className="min-w-0 sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Amount (INR ₹) *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 text-sm font-semibold">₹</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl pl-7 pr-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* Category */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => {
                  const newCat = e.target.value;
                  setCategory(newCat);
                  const matched = activeCategories.find((c) => c.name === newCat);
                  if (matched && matched.sub_categories.length > 0) {
                    setSubCategory(matched.sub_categories[0]);
                  } else {
                    setSubCategory('');
                  }
                }}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              >
                {categoryNames.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Sub-Category */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Sub-Category
              </label>
              {availableSubCategories.length > 0 ? (
                <select
                  value={subCategory}
                  onChange={(e) => setSubCategory(e.target.value)}
                  className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
                >
                  <option value="">None / General</option>
                  {availableSubCategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  placeholder="Optional sub-category"
                  value={subCategory}
                  onChange={(e) => setSubCategory(e.target.value)}
                  className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
                />
              )}
            </div>

            {/* Date */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Date *
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Time */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Time *
              </label>
              <input
                type="time"
                required
                value={expenseTime}
                onChange={(e) => setExpenseTime(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Payment Type */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Payment Type *
              </label>
              <select
                value={paymentType}
                onChange={(e) => setPaymentType(e.target.value as PaymentMethod)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Paid From */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Paid From *
              </label>
              <select
                value={paidFrom}
                onChange={(e) => setPaidFrom(e.target.value as PaidFromSource)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              >
                {PAID_FROM_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Admin Reference Numbers */}
            {canEditRefs && (
              <>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-sky-300 mb-1.5">
                    Receipt / Ref Code (Admin)
                  </label>
                  <input
                    type="text"
                    value={receiptCode}
                    onChange={(e) => setReceiptCode(e.target.value)}
                    className="w-full min-w-0 bg-slate-950/70 border border-sky-500/40 rounded-xl px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-sky-300 mb-1.5">
                    Sequential Doc # (EXP/...)
                  </label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    placeholder="EXP/CO1/2026-27/0001"
                    className="w-full min-w-0 bg-slate-950/70 border border-sky-500/40 rounded-xl px-3 py-2 text-sm text-sky-300 font-mono focus:outline-none focus:border-sky-400"
                  />
                </div>
              </>
            )}

            {/* Merchant / Payee */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Merchant / Payee
              </label>
              <input
                type="text"
                value={merchantOrPayee}
                onChange={(e) => setMerchantOrPayee(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Payment ID / UTR */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Payment ID / UTR
              </label>
              <input
                type="text"
                value={paymentId}
                onChange={(e) => setPaymentId(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Description / Reason */}
            <div className="min-w-0 sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Description / Reason *
              </label>
              <textarea
                required
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500 resize-none"
              />
            </div>
          </div>

          {/* Action buttons */}
          <div className="pt-4 flex flex-wrap items-center justify-end gap-2.5 sm:gap-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="py-2.5 px-5 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] text-white text-xs font-semibold flex items-center gap-2 shadow-lg shadow-sky-600/20 transition-all disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Saving &amp; Re-syncing...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
