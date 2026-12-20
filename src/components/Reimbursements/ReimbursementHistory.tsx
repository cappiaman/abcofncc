// ==============================================================================
// REIMBURSEMENT HISTORY PAGE (Accessible to All Users)
// - Workers: See their own settled payouts, pending dues, payout slips & CA PDFs
// - Admins / Secondary Admins: Filter full history by company, person, dates, search,
//   download Letterhead CA PDFs, and send via Outlook Email or WhatsApp with PDF
// ==============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeIndianRupee,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Filter,
  Hash,
  History,
  Mail,
  MessageSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Company, DEFAULT_COMPANIES, Expense, Profile, Reimbursement } from '../../types';
import { supabase } from '../../lib/supabase';
import { generateReimbursementPdf, getExpenseAttachments } from '../../lib/reimbursementPdf';
import { formatDate, formatINR } from '../../lib/utils';
import { ReceiptPreviewModal } from '../Expenses/ReceiptPreviewModal';
import { SendVoucherModal } from './SendVoucherModal';
import { RevokeVoucherModal } from './RevokeVoucherModal';
import { EditVoucherRefModal } from './EditVoucherRefModal';

interface ReimbursementHistoryProps {
  expenses: Expense[];
  reimbursements: Reimbursement[];
  companies: Company[];
  selectedCompanyId?: string;
  onRefresh?: () => void;
  onBackToPayouts?: () => void;
  onOpenIntegrationsSetup?: () => void;
}

export const ReimbursementHistory: React.FC<ReimbursementHistoryProps> = ({
  expenses,
  reimbursements,
  companies,
  selectedCompanyId,
  onRefresh,
  onBackToPayouts,
  onOpenIntegrationsSetup,
}) => {
  const { user, profile, canManageReimbursements, hasPermission } = useAuth();
  const canViewAllHistory =
    canManageReimbursements ||
    hasPermission('reimbursement_history_all') ||
    hasPermission('ca_reports');
  const canEditRefs = hasPermission('edit_doc_refs');
  const effectiveCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const [profilesList, setProfilesList] = useState<Profile[]>([]);
  const [companyFilter, setCompanyFilter] = useState<string>(selectedCompanyId || '');
  const [personFilter, setPersonFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);

  const [previewExpense, setPreviewExpense] = useState<Expense | null>(null);

  const [sendModalState, setSendModalState] = useState<{
    reimbursement: Reimbursement;
    linkedExpenses: Expense[];
    channel: 'outlook' | 'whatsapp';
    target: 'ca' | 'worker';
  } | null>(null);
  const [revokingState, setRevokingState] = useState<{
    reimbursement: Reimbursement;
    linkedExpenses: Expense[];
  } | null>(null);
  const [editingRefVoucher, setEditingRefVoucher] = useState<Reimbursement | null>(null);

  useEffect(() => {
    setCompanyFilter(selectedCompanyId || '');
  }, [selectedCompanyId]);

  useEffect(() => {
    if (!canManageReimbursements) return;
    supabase
      .from('profiles')
      .select('*')
      .order('full_name')
      .then(({ data }) => {
        if (data) setProfilesList(data as Profile[]);
      });
  }, [canManageReimbursements]);

  const profileByUserId = useMemo(() => {
    const map = new Map<string, Profile>();
    profilesList.forEach((p) => map.set(p.id, p));
    return map;
  }, [profilesList]);

  // Scope vouchers: admins see all; members see only their own payouts
  const visibleReimbursements = useMemo(() => {
    const myEmail = (profile?.email || user?.email || '').toLowerCase();
    const myName = (profile?.full_name || '').toLowerCase();

    return reimbursements.filter((rmb) => {
      if (!canViewAllHistory) {
        const matchesUser =
          (user?.id && rmb.recipient_user_id === user.id) ||
          (myEmail && (rmb.recipient_email || '').toLowerCase() === myEmail) ||
          (myName && rmb.recipient_name.toLowerCase() === myName);
        if (!matchesUser) return false;
      }

      if (companyFilter && rmb.company_id !== companyFilter) return false;
      if (personFilter && rmb.recipient_name.toLowerCase() !== personFilter.toLowerCase()) {
        return false;
      }
      if (startDate && rmb.payment_date < startDate) return false;
      if (endDate && rmb.payment_date > endDate) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const rmbIdSet = new Set(rmb.expense_ids || []);
        const linked = expenses.filter((e) => e.reimbursement_id === rmb.id || rmbIdSet.has(e.id));
        const matchFields = [
          rmb.voucher_code,
          rmb.recipient_name,
          rmb.payment_reference,
          rmb.payment_method,
          rmb.notes,
          ...linked.map((e) => `${e.receipt_code} ${e.merchant_or_payee} ${e.description}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!matchFields.includes(q)) return false;
      }
      return true;
    });
  }, [
    reimbursements,
    canManageReimbursements,
    user?.id,
    user?.email,
    profile?.email,
    profile?.full_name,
    companyFilter,
    personFilter,
    startDate,
    endDate,
    searchTerm,
    expenses,
  ]);

  // Personal or company-wide awaiting-payout metrics
  const personalPendingStats = useMemo(() => {
    const scopeExpenses = expenses.filter((exp) => {
      if (companyFilter && exp.company_id !== companyFilter) return false;
      if (!canViewAllHistory && user?.id && exp.user_id !== user.id) return false;
      return exp.paid_from === 'Personal Account' || exp.paid_from === 'Personal Cash';
    });

    let pendingReviewAmt = 0;
    let approvedUnpaidAmt = 0;
    scopeExpenses.forEach((exp) => {
      const rem = Math.max(0, Number(exp.amount) - Number(exp.reimbursed_amount || 0));
      if (exp.reimbursement_status === 'reimbursed' || rem <= 0.01) return;
      if (exp.review_status === 'approved') {
        approvedUnpaidAmt += rem;
      } else {
        pendingReviewAmt += rem;
      }
    });
    return { pendingReviewAmt, approvedUnpaidAmt };
  }, [expenses, companyFilter, canManageReimbursements, user?.id]);

  const uniqueRecipients = useMemo(() => {
    const names = new Set<string>();
    reimbursements.forEach((r) => {
      if (r.recipient_name) names.add(r.recipient_name);
    });
    return Array.from(names).sort();
  }, [reimbursements]);

  const activeVouchers = visibleReimbursements.filter((r) => r.status !== 'cancelled');
  const revokedVouchers = visibleReimbursements.filter((r) => r.status === 'cancelled');
  const totalSettledAmount = activeVouchers.reduce((s, r) => s + Number(r.total_amount), 0);
  const totalSettledTxns = activeVouchers.reduce((s, r) => s + Number(r.expense_count || 0), 0);

  const handleDownloadPdf = async (rmb: Reimbursement, linkedExpenses: Expense[]) => {
    setGeneratingPdfId(rmb.id);
    try {
      const comp = effectiveCompanies.find((c) => c.id === rmb.company_id) || effectiveCompanies[0];
      await generateReimbursementPdf({
        reimbursement: rmb,
        expenses: linkedExpenses,
        company: comp,
      });
    } catch (err) {
      console.error('Failed to generate CA PDF:', err);
      alert('Failed to generate CA PDF. Please try again.');
    } finally {
      setGeneratingPdfId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[11px] font-bold tracking-wider uppercase text-sky-400 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" />
            <span>{canManageReimbursements ? 'Company Payout Ledger' : 'Personal Reimbursement Ledger'}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-white mt-0.5">
            Reimbursement History &amp; CA Vouchers
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {canManageReimbursements
              ? 'All settled payouts, bank transfer slips, green-marked bills, and 1-click Outlook / WhatsApp CA PDF sharing.'
              : 'Track payouts received from the company, view bank transfer slips, and download your official reimbursement PDFs.'}
          </p>
        </div>

        {canManageReimbursements && onBackToPayouts && (
          <button
            type="button"
            onClick={onBackToPayouts}
            className="px-3.5 py-2 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Approve &amp; Settle Panel</span>
          </button>
        )}
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="fyn-glass-card rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Total Paid / Settled</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-emerald-400 mt-1">
            {formatINR(totalSettledAmount)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            Across {visibleReimbursements.length} voucher{visibleReimbursements.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="fyn-glass-card rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <BadgeIndianRupee className="w-3.5 h-3.5 text-sky-400" />
            <span>Bills Settled</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-white mt-1">
            {totalSettledTxns}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Marked green in Sheet</div>
        </div>

        <div className="fyn-glass-card rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />
            <span>Approved • Due Payout</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-sky-300 mt-1">
            {formatINR(personalPendingStats.approvedUnpaidAmt)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Queued for payment</div>
        </div>

        <div className="fyn-glass-card rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Pending Admin Review</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-amber-300 mt-1">
            {formatINR(personalPendingStats.pendingReviewAmt)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Awaiting approval</div>
        </div>
      </div>

      {/* Filters */}
      <div className="fyn-glass-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-300">
          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-sky-400" />
            <span>Filter Reimbursement Vouchers</span>
          </div>
          {(searchTerm || companyFilter || personFilter || startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setCompanyFilter('');
                setPersonFilter('');
                setStartDate('');
                setEndDate('');
              }}
              className="text-[11px] text-sky-400 hover:underline"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search voucher, UTR, payee, receipt code..."
              className="w-full bg-black border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
            />
          </div>

          <select
            aria-label="Filter company"
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
          >
            <option value="">All Companies</option>
            {effectiveCompanies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} - {c.name}
              </option>
            ))}
          </select>

          {canManageReimbursements ? (
            <select
              aria-label="Filter person"
              value={personFilter}
              onChange={(e) => setPersonFilter(e.target.value)}
              className="bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">All People ({uniqueRecipients.length})</option>
              {uniqueRecipients.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex items-center px-3 py-2 rounded-xl bg-black/50 border border-slate-800 text-xs text-slate-400">
              <User className="w-3.5 h-3.5 mr-1.5 text-sky-400" />
              <span className="truncate">{profile?.full_name || 'My Payouts'}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              aria-label="From date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="bg-black border border-slate-800 rounded-xl px-2 py-2 text-[11px] text-white"
            />
            <input
              type="date"
              aria-label="To date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="bg-black border border-slate-800 rounded-xl px-2 py-2 text-[11px] text-white"
            />
          </div>
        </div>
      </div>

      {/* Voucher History List */}
      <div className="space-y-3">
        {visibleReimbursements.length === 0 ? (
          <div className="fyn-glass-card rounded-2xl p-10 text-center space-y-2">
            <History className="w-8 h-8 text-slate-600 mx-auto" />
            <div className="text-sm font-semibold text-slate-300">
              No settled reimbursement vouchers found
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Once expenses are approved and settled in Reimbursements, every payout voucher, bank slip, and
              Letterhead CA PDF appears here.
            </p>
          </div>
        ) : (
          visibleReimbursements.map((rmb) => {
            const rmbIdSet = new Set(rmb.expense_ids || []);
            const linkedExpenses = expenses.filter(
              (e) => e.reimbursement_id === rmb.id || rmbIdSet.has(e.id)
            );
            const comp = effectiveCompanies.find((c) => c.id === rmb.company_id);
            const dates = linkedExpenses.map((e) => e.expense_date).filter(Boolean).sort();
            const periodLabel =
              dates.length > 0 && dates[0] !== dates[dates.length - 1]
                ? `${formatDate(dates[0])} → ${formatDate(dates[dates.length - 1])}`
                : formatDate(dates[0] || rmb.payment_date);
            const recipientProfile = rmb.recipient_user_id
              ? profileByUserId.get(rmb.recipient_user_id)
              : undefined;
            const isRevoked = rmb.status === 'cancelled';

            return (
              <div
                key={rmb.id}
                className={`fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3 ${
                  isRevoked ? 'border-rose-500/40 opacity-90' : ''
                }`}
              >
                <div className="flex flex-col gap-3">
                  <div className="space-y-1.5 min-w-0 w-full">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`font-mono text-xs font-bold ${
                          isRevoked ? 'text-rose-400 line-through' : 'text-sky-400'
                        }`}
                      >
                        {rmb.voucher_code}
                      </span>
                      {rmb.doc_number && (
                        <span className="px-2 py-0.5 rounded-lg bg-sky-500/10 border border-sky-500/30 font-mono text-[10px] text-sky-300">
                          {rmb.doc_number}
                        </span>
                      )}
                      {isRevoked ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          REVOKED • REVERSED ({revokedVouchers.length > 0 ? 'AUDIT TRAIL' : ''})
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          SETTLED • SHEET GREEN
                        </span>
                      )}
                      {comp && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                          <Building2 className="w-3 h-3" />
                          {comp.code}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-lg bg-black border border-slate-800 text-[10px] text-slate-300">
                        Period: {periodLabel}
                      </span>
                    </div>

                    <div className="text-sm sm:text-base font-bold text-white">
                      {isRevoked ? 'Revoked Payout ' : 'Paid '}
                      {formatINR(rmb.total_amount)} to {rmb.recipient_name}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        ({rmb.recipient_role_label})
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        Paid on {formatDate(rmb.payment_date)}
                      </span>
                      <span>• {rmb.payment_method}</span>
                      <span>• From: {rmb.paid_from}</span>
                      {rmb.payment_reference && (
                        <span className="font-mono text-sky-300">• UTR: {rmb.payment_reference}</span>
                      )}
                      <span>• Approved by {rmb.approved_by_name}</span>
                    </div>

                    {isRevoked && (
                      <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5 mt-1">
                        <strong>Revoked</strong>
                        {rmb.revoked_by_name ? ` by ${rmb.revoked_by_name}` : ''}
                        {rmb.revoked_at ? ` on ${formatDate(rmb.revoked_at.slice(0, 10))}` : ''}
                        {rmb.revoke_reason ? ` — Reason: ${rmb.revoke_reason}` : ''}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-800/80 w-full">
                    {(rmb.payment_slip_drive_url || rmb.payment_slip_path || rmb.payment_slip_drive_id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewExpense({
                            id: rmb.id,
                            receipt_code: rmb.voucher_code,
                            company_id: rmb.company_id,
                            user_id: rmb.recipient_user_id || '',
                            expense_date: rmb.payment_date,
                            expense_time: '00:00:00',
                            expense_timestamp: rmb.created_at,
                            category: 'Reimbursement Payout Slip',
                            payment_type: (rmb.payment_method as any) || 'Bank Transfer',
                            paid_from: 'Company Account',
                            merchant_or_payee: `Payout Slip — ${rmb.recipient_name}`,
                            description: rmb.notes || 'Company payout payment slip',
                            payment_id: rmb.payment_reference || '',
                            amount: Number(rmb.total_amount),
                            receipt_image_path: rmb.payment_slip_path,
                            drive_file_id: rmb.payment_slip_drive_id,
                            drive_file_url: rmb.payment_slip_drive_url,
                            receipt_attachments: [
                              {
                                path: rmb.payment_slip_path,
                                drive_file_id: rmb.payment_slip_drive_id,
                                drive_file_url: rmb.payment_slip_drive_url,
                                name: `${rmb.voucher_code} Payout Slip`,
                              },
                            ],
                            sync_status: 'synced',
                            created_at: rmb.created_at,
                            updated_at: rmb.updated_at,
                          })
                        }
                        className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-sky-400" />
                        <span>View Slip</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(rmb, linkedExpenses)}
                      disabled={generatingPdfId === rmb.id}
                      className="fyn-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {generatingPdfId === rmb.id ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>CA Letterhead PDF</span>
                    </button>

                    {canManageReimbursements && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setSendModalState({
                              reimbursement: rmb,
                              linkedExpenses,
                              channel: 'outlook',
                              target: 'ca',
                            })
                          }
                          className="px-3 py-2 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>Send Outlook PDF</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setSendModalState({
                              reimbursement: rmb,
                              linkedExpenses,
                              channel: 'whatsapp',
                              target: 'worker',
                            })
                          }
                          className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>WhatsApp PDF</span>
                        </button>

                        {canEditRefs && (
                          <button
                            type="button"
                            onClick={() => setEditingRefVoucher(rmb)}
                            className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
                          >
                            <Hash className="w-3.5 h-3.5 text-sky-400" />
                            <span>Edit Ref #</span>
                          </button>
                        )}

                        {!isRevoked && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevokingState({ reimbursement: rmb, linkedExpenses })
                            }
                            className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Clickable Settled Bills Strip */}
                {linkedExpenses.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500 mr-1">Settled Bills ({linkedExpenses.length}):</span>
                    {linkedExpenses.map((exp) => {
                      const atts = getExpenseAttachments(exp);
                      return (
                        <button
                          key={exp.id}
                          type="button"
                          disabled={atts.length === 0}
                          onClick={() => atts.length > 0 && setPreviewExpense(exp)}
                          className="px-2 py-1 rounded-lg bg-black border border-slate-800 hover:border-sky-500/40 text-slate-300 font-mono inline-flex items-center gap-1.5 disabled:opacity-60"
                        >
                          <span>{exp.receipt_code}:</span>
                          <span className="text-emerald-400">{formatINR(exp.amount)}</span>
                          {atts.length > 0 && <Paperclip className="w-3 h-3 text-sky-400" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {rmb.notes && (
                  <div className="text-[11px] text-slate-400 italic">Note: {rmb.notes}</div>
                )}

                {recipientProfile?.phone && !rmb.recipient_phone && (
                  <div className="hidden">{recipientProfile.phone}</div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Receipt / Payout Slip Modal */}
      <ReceiptPreviewModal
        expense={previewExpense}
        onClose={() => setPreviewExpense(null)}
      />

      {/* Outlook + WhatsApp PDF Send Modal */}
      {sendModalState && (
        <SendVoucherModal
          isOpen={Boolean(sendModalState)}
          reimbursement={sendModalState.reimbursement}
          linkedExpenses={sendModalState.linkedExpenses}
          company={
            effectiveCompanies.find((c) => c.id === sendModalState.reimbursement.company_id) ||
            effectiveCompanies[0]
          }
          defaultChannel={sendModalState.channel}
          defaultTarget={sendModalState.target}
          workerPhoneFallback={
            sendModalState.reimbursement.recipient_user_id
              ? profileByUserId.get(sendModalState.reimbursement.recipient_user_id)?.phone || ''
              : ''
          }
          onClose={() => setSendModalState(null)}
          onOpenIntegrationsSetup={onOpenIntegrationsSetup}
        />
      )}

      {/* Revoke Voucher Modal */}
      <RevokeVoucherModal
        reimbursement={revokingState?.reimbursement || null}
        linkedExpenses={revokingState?.linkedExpenses || []}
        onClose={() => setRevokingState(null)}
        onRevoked={() => {
          onRefresh?.();
        }}
      />

      {/* Admin Edit Transaction Reference Modal */}
      <EditVoucherRefModal
        reimbursement={editingRefVoucher}
        onClose={() => setEditingRefVoucher(null)}
        onSaved={() => onRefresh?.()}
      />
    </div>
  );
};
