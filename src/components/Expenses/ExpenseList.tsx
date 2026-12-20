// ==============================================================================
// EXPENSE LIST & HISTORY COMPONENT
// Features: Search, Multi-Filter, Mobile Cards, Desktop Table, Sync Badges, Retries
// ==============================================================================

import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  Expense,
  Company,
  Project,
  ExpenseCategoryConfig,
  DEFAULT_EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  PAID_FROM_SOURCES,
  DEFAULT_COMPANIES,
} from '../../types';
import { supabase, triggerExpenseSync, triggerExpenseDeleteSync } from '../../lib/supabase';
import {
  formatINR,
  formatDate,
  formatTime12,
  getExpenseProjectIds,
  getExpenseProjects,
} from '../../lib/utils';
import { ExpenseModal } from './ExpenseModal';
import { ReceiptPreviewModal } from './ReceiptPreviewModal';
import { ExpenseClarificationModal } from './ExpenseClarificationModal';
import { ExpenseChatModal } from './ExpenseChatModal';
import {
  Search,
  Filter,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RotateCw,
  Edit2,
  Trash2,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Building2,
  Calendar,
  X,
  CreditCard,
  Coins,
  MessageSquareWarning,
  BadgeIndianRupee,
  History,
  MessageCircle,
} from 'lucide-react';

interface ExpenseListProps {
  expenses: Expense[];
  companies: Company[];
  projects?: Project[];
  categories?: ExpenseCategoryConfig[];
  onRefresh: () => void;
  selectedCompanyId?: string;
  onOpenReimbursementHistory?: () => void;
}

export const ExpenseList: React.FC<ExpenseListProps> = ({
  expenses,
  companies,
  projects = [],
  categories = DEFAULT_EXPENSE_CATEGORIES,
  onRefresh,
  selectedCompanyId,
  onOpenReimbursementHistory,
}) => {
  const { user, isAdmin, canManageReimbursements, hasPermission } = useAuth();
  const canViewAllExpenses =
    isAdmin || hasPermission('view_all_expenses') || hasPermission('ca_reports');
  const effectiveCompanies = companies && companies.length > 0 ? companies : DEFAULT_COMPANIES;
  const filterCategoryOptions = Array.from(
    new Set([
      ...(categories && categories.length > 0 ? categories : DEFAULT_EXPENSE_CATEGORIES).map(
        (c) => c.name
      ),
      ...expenses.map((e) => e.category).filter(Boolean),
    ])
  );

  // Filters
  const [filterSettlementView, setFilterSettlementView] = useState<'all' | 'to_pay' | 'paid' | 'queried'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCompany, setFilterCompany] = useState<string>(selectedCompanyId || '');
  const [filterProject, setFilterProject] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('');
  const [filterPaymentType, setFilterPaymentType] = useState<string>('');
  const [filterPaidFrom, setFilterPaidFrom] = useState<string>('');
  const [filterSyncStatus, setFilterSyncStatus] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Modals
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [previewExpense, setPreviewExpense] = useState<Expense | null>(null);
  const [clarifyingExpense, setClarifyingExpense] = useState<Expense | null>(null);
  const [chattingExpense, setChattingExpense] = useState<Expense | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  // Sync Retry handler
  const handleRetrySync = async (expense: Expense) => {
    setRetryingId(expense.id);
    try {
      await triggerExpenseSync(expense.id);
      onRefresh();
    } catch (err) {
      console.error('Retry failed:', err);
    } finally {
      setTimeout(() => setRetryingId(null), 800);
    }
  };

  // Delete Expense handler
  const handleDelete = async (expense: Expense) => {
    const confirmDelete = window.confirm(
      `Are you sure you want to delete expense ${expense.receipt_code} (${formatINR(expense.amount)})?`
    );
    if (!confirmDelete) return;

    setIsDeletingId(expense.id);
    try {
      const { error } = await supabase.from('expenses').delete().eq('id', expense.id);
      if (error) throw error;
      if (expense.receipt_code && expense.company_id) {
        const sheetRes = await triggerExpenseDeleteSync(expense.receipt_code, expense.company_id);
        if (!sheetRes.success) {
          console.warn('Deleted from database, but Google Sheet row cleanup failed:', sheetRes.error);
        }
      }
      onRefresh();
    } catch (err: any) {
      alert(`Failed to delete: ${err.message}`);
    } finally {
      setIsDeletingId(null);
    }
  };

  // Filter expenses (Workers see strictly their own uploaded transactions unless view_all_expenses is granted)
  const filteredExpenses = expenses.filter((exp) => {
    if (!canViewAllExpenses && user?.id && exp.user_id !== user.id) return false;

    // Company
    const compFilter = filterCompany || selectedCompanyId;
    if (compFilter && exp.company_id !== compFilter) return false;

    // Project (matches any linked project ID)
    const expProjectIds = getExpenseProjectIds(exp);
    if (filterProject && !expProjectIds.includes(filterProject)) return false;

    // Search term (Receipt Code, Merchant, Description, Sub-category, Payment ID, Project)
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      const codeMatch = exp.receipt_code.toLowerCase().includes(term);
      const merchantMatch = (exp.merchant_or_payee || '').toLowerCase().includes(term);
      const descMatch = exp.description.toLowerCase().includes(term);
      const subCatMatch = (exp.sub_category || '').toLowerCase().includes(term);
      const paymentIdMatch = (exp.payment_id || '').toLowerCase().includes(term);
      const linkedProjects = getExpenseProjects(exp, projects);
      const projectMatch = linkedProjects.some(
        (p) =>
          p.name.toLowerCase().includes(term) ||
          (p.code || '').toLowerCase().includes(term)
      );
      if (
        !codeMatch &&
        !merchantMatch &&
        !descMatch &&
        !subCatMatch &&
        !paymentIdMatch &&
        !projectMatch
      ) {
        return false;
      }
    }

    // Category
    if (filterCategory && exp.category !== filterCategory) return false;

    // Payment Type
    if (filterPaymentType && exp.payment_type !== filterPaymentType) return false;

    // Paid From
    if (filterPaidFrom && exp.paid_from !== filterPaidFrom) return false;

    // Sync Status
    if (filterSyncStatus && exp.sync_status !== filterSyncStatus) return false;

    // 2-Type Company Payment View + Queried
    const isPersonal = exp.paid_from === 'Personal Account' || exp.paid_from === 'Personal Cash';
    const isReimbursed = exp.reimbursement_status === 'reimbursed';
    if (filterSettlementView === 'to_pay' && (!isPersonal || isReimbursed)) return false;
    if (filterSettlementView === 'paid' && isPersonal && !isReimbursed) return false;
    if (
      filterSettlementView === 'queried' &&
      exp.review_status !== 'disapproved' &&
      exp.review_status !== 'resubmitted'
    ) {
      return false;
    }

    // Date Range
    if (startDate && exp.expense_date < startDate) return false;
    if (endDate && exp.expense_date > endDate) return false;

    return true;
  });

  // Calculate filtered totals
  const totalAmount = filteredExpenses.reduce((sum, item) => sum + Number(item.amount), 0);

  const clearFilters = () => {
    setFilterSettlementView('all');
    setSearchTerm('');
    setFilterCompany('');
    setFilterProject('');
    setFilterCategory('');
    setFilterPaymentType('');
    setFilterPaidFrom('');
    setFilterSyncStatus('');
    setStartDate('');
    setEndDate('');
  };

  const hasActiveFilters = Boolean(
    filterSettlementView !== 'all' ||
    searchTerm ||
    filterCompany ||
    filterProject ||
    filterCategory ||
    filterPaymentType ||
    filterPaidFrom ||
    filterSyncStatus ||
    startDate ||
    endDate
  );

  return (
    <div className="w-full min-w-0 space-y-4 pb-6">
      {/* 2-Type Ledger Switcher: To Be Paid by Company vs Already Paid by Company */}
      <div className="fyn-glass-card rounded-2xl p-2 flex flex-wrap gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => setFilterSettlementView('all')}
          className={`px-3 py-2 rounded-xl font-semibold transition-all ${
            filterSettlementView === 'all'
              ? 'fyn-pill-active text-white'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {canViewAllExpenses ? 'All Expenses' : 'My Transactions'} (
          {canViewAllExpenses
            ? expenses.length
            : expenses.filter((e) => user?.id && e.user_id === user.id).length}
          )
        </button>
        <button
          type="button"
          onClick={() => setFilterSettlementView('to_pay')}
          className={`px-3 py-2 rounded-xl font-semibold transition-all inline-flex items-center gap-1.5 ${
            filterSettlementView === 'to_pay'
              ? 'fyn-pill-active text-amber-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <BadgeIndianRupee className="w-3.5 h-3.5 text-amber-400" />
          To Be Paid by Company
        </button>
        <button
          type="button"
          onClick={() => setFilterSettlementView('paid')}
          className={`px-3 py-2 rounded-xl font-semibold transition-all inline-flex items-center gap-1.5 ${
            filterSettlementView === 'paid'
              ? 'fyn-pill-active text-emerald-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          Already Paid by Company
        </button>
        <button
          type="button"
          onClick={() => setFilterSettlementView('queried')}
          className={`px-3 py-2 rounded-xl font-semibold transition-all inline-flex items-center gap-1.5 ${
            filterSettlementView === 'queried'
              ? 'fyn-pill-active text-rose-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <MessageSquareWarning className="w-3.5 h-3.5 text-rose-400" />
          Needs Proof / Queried
        </button>

        {onOpenReimbursementHistory && (
          <button
            type="button"
            onClick={onOpenReimbursementHistory}
            className="ml-auto px-3 py-2 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-sky-300 font-semibold inline-flex items-center gap-1.5 transition-all"
          >
            <History className="w-3.5 h-3.5" />
            <span>Reimbursement History →</span>
          </button>
        )}
      </div>

      {/* Search and Filters Header */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 sm:p-5 shadow-lg space-y-4 overflow-hidden">
        {/* Search Bar */}
        <div className="relative">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search by Receipt Code (e.g. CO1-20261127-001), Merchant, Description, or UTR..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pl-10 pr-10 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 transition-colors"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-3.5 top-3 text-slate-500 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Filter Controls Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 text-xs">
          {/* Company */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Company</label>
            <select
              value={filterCompany}
              onChange={(e) => setFilterCompany(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Companies</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} - {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Project */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Project</label>
            <select
              value={filterProject}
              onChange={(e) => setFilterProject(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.code ? `(${p.code})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Category */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Category</label>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Categories</option>
              {filterCategoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Method */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Payment Method</label>
            <select
              value={filterPaymentType}
              onChange={(e) => setFilterPaymentType(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Methods</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Paid From */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Paid From</label>
            <select
              value={filterPaidFrom}
              onChange={(e) => setFilterPaidFrom(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Sources</option>
              {PAID_FROM_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {/* Sync Status */}
          <div className="min-w-0">
            <label className="block text-[11px] text-slate-400 mb-1 truncate">Sync Status</label>
            <select
              value={filterSyncStatus}
              onChange={(e) => setFilterSyncStatus(e.target.value)}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
            >
              <option value="">All Sync States</option>
              <option value="synced">Synced (Live)</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed / Retry</option>
            </select>
          </div>

          {/* Reset Filters button */}
          <div className="flex items-end">
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors flex items-center justify-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                Clear Filters
              </button>
            )}
          </div>
        </div>

        {/* Filter Stats Bar */}
        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <span className="text-slate-400">
              Showing <span className="font-semibold text-white">{filteredExpenses.length}</span>{' '}
              {filteredExpenses.length === 1 ? 'expense' : 'expenses'}
            </span>
            <a
              href={`https://docs.google.com/spreadsheets/d/${(effectiveCompanies.find((c) => c.id === (filterCompany || selectedCompanyId)) || effectiveCompanies[0]).google_sheet_id}/edit`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span>Open in Google Sheets</span>
              <ExternalLink className="w-3 h-3 opacity-70" />
            </a>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-400">Total Filtered:</span>
            <span className="text-base font-bold text-emerald-400 font-mono">
              {formatINR(totalAmount)}
            </span>
          </div>
        </div>
      </div>

      {/* Expenses Content: Mobile Cards + Desktop Table */}
      {filteredExpenses.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-slate-800/80 text-slate-500 mx-auto flex items-center justify-center mb-3">
            <Filter className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-white">No expenses found</h3>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            {hasActiveFilters
              ? 'Try adjusting your search query or removing filters.'
              : 'Start logging daily expenses using the AI Scan or Cash tabs.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Card View (hidden on lg screens) */}
          <div className="space-y-3 lg:hidden">
            {filteredExpenses.map((exp) => {
              const attachmentCount = Array.isArray(exp.receipt_attachments)
                ? exp.receipt_attachments.length
                : 0;
              const hasReceipt = Boolean(
                exp.receipt_image_path || exp.drive_file_url || attachmentCount > 0
              );
              const isOwner = user?.id === exp.user_id;
              const canEdit = isAdmin || isOwner;
              const linkedProjects = getExpenseProjects(exp, projects);

              return (
                <div
                  key={exp.id}
                  className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-md space-y-3 overflow-hidden min-w-0"
                >
                  {/* Top Bar: Code, Date & Amount */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-sky-400 break-all">
                          {exp.receipt_code}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-slate-300 shrink-0">
                          {exp.company?.code || 'CO'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                        <Calendar className="w-3 h-3 text-slate-500 shrink-0" />
                        <span>{formatDate(exp.expense_date)}</span>
                        <span>•</span>
                        <span>{formatTime12(exp.expense_time)}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-base font-bold text-emerald-400 font-mono">
                        {formatINR(exp.amount)}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[110px]">
                        by {exp.user?.full_name || 'Member'}
                      </div>
                    </div>
                  </div>

                  {/* Description & Payee */}
                  <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs space-y-1 min-w-0">
                    <div className="font-medium text-white break-words">{exp.description}</div>
                    {exp.merchant_or_payee && (
                      <div className="text-[11px] text-slate-400 flex items-start gap-1 min-w-0">
                        <span className="text-slate-500 shrink-0">Payee:</span>
                        <span className="break-words min-w-0">{exp.merchant_or_payee}</span>
                      </div>
                    )}
                    {exp.payment_id && (
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        Ref/UTR: {exp.payment_id}
                      </div>
                    )}
                  </div>

                  {/* Metadata Tags */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-slate-800/90 text-slate-300 border border-slate-700/60">
                      {exp.category}
                    </span>
                    {exp.sub_category && (
                      <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">
                        {exp.sub_category}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-slate-800/90 text-slate-300 border border-slate-700/60">
                      {exp.payment_type}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-800/90 text-slate-300 border border-slate-700/60">
                      {exp.paid_from}
                    </span>
                    {exp.reimbursement_status === 'reimbursed' && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                        Reimbursed
                      </span>
                    )}
                    {exp.reimbursement_status === 'partial' && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                        Partial {formatINR(exp.reimbursed_amount || 0)}
                      </span>
                    )}
                    {exp.review_status === 'disapproved' && (
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/40 font-semibold">
                        Disapproved • Proof Needed
                      </span>
                    )}
                    {exp.review_status === 'resubmitted' && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold">
                        Proof Replied • Review
                      </span>
                    )}
                    {exp.review_status === 'approved' && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                        Cleared
                      </span>
                    )}
                    {linkedProjects.map((proj) => (
                      <span
                        key={proj.id}
                        className="px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-300 border border-purple-500/30"
                      >
                        {proj.name}
                      </span>
                    ))}
                  </div>

                  {/* Footer & Actions */}
                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                    {/* Sync Status Badge */}
                    <div>
                      {exp.sync_status === 'synced' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          <CheckCircle2 className="w-3 h-3" />
                          Synced to Sheets
                        </span>
                      ) : exp.sync_status === 'pending' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          <Clock className="w-3 h-3 animate-spin" />
                          Sync Pending
                        </span>
                      ) : (
                        <button
                          onClick={() => handleRetrySync(exp)}
                          disabled={retryingId === exp.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 transition-colors"
                        >
                          <RotateCw
                            className={`w-3 h-3 ${retryingId === exp.id ? 'animate-spin' : ''}`}
                          />
                          Retry Sync
                        </button>
                      )}
                    </div>

                    {/* Action buttons */}
                    <div className="flex items-center gap-2">
                      {hasReceipt && (
                        <button
                          onClick={() => setPreviewExpense(exp)}
                          className="p-1.5 rounded-lg bg-slate-800 text-sky-400 hover:bg-slate-700 transition-colors inline-flex items-center gap-1 text-[11px] font-semibold"
                          title="View Receipt"
                        >
                          <Eye className="w-4 h-4" />
                          {attachmentCount > 1 && <span>{attachmentCount}</span>}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setChattingExpense(exp)}
                        className="p-1.5 rounded-lg bg-slate-800 text-sky-300 hover:bg-slate-700 transition-colors inline-flex items-center gap-1 text-[11px] font-semibold"
                        title="Open Expense Chat & Attach Proofs"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>Chat</span>
                      </button>

                      {(canManageReimbursements ||
                        (isOwner &&
                          (exp.review_status === 'disapproved' || exp.review_status === 'resubmitted'))) && (
                        <button
                          onClick={() => setClarifyingExpense(exp)}
                          className={`p-1.5 rounded-lg transition-colors inline-flex items-center gap-1 text-[11px] font-semibold ${
                            exp.review_status === 'disapproved'
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                          }`}
                          title={
                            isOwner && exp.review_status === 'disapproved'
                              ? 'Reply & Upload Proof'
                              : 'Disapprove / Review Proof'
                          }
                        >
                          <MessageSquareWarning className="w-4 h-4" />
                          {isOwner && exp.review_status === 'disapproved' && <span>Reply</span>}
                        </button>
                      )}

                      {canEdit && (
                        <button
                          onClick={() => setEditingExpense(exp)}
                          className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                          title="Edit"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}

                      {canEdit && (
                        <button
                          onClick={() => handleDelete(exp)}
                          disabled={isDeletingId === exp.id}
                          className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-rose-400 hover:bg-slate-700 transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View (visible on lg screens) */}
          <div className="hidden lg:block bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400 font-semibold">
                    <th className="py-3 px-4">Receipt Code</th>
                    <th className="py-3 px-3">Date & Time</th>
                    <th className="py-3 px-3">Company</th>
                    <th className="py-3 px-3">Logged By</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-3">Payment</th>
                    <th className="py-3 px-3">Paid From</th>
                    <th className="py-3 px-4">Description / Payee</th>
                    <th className="py-3 px-4 text-right">Amount (INR)</th>
                    <th className="py-3 px-3 text-center">Receipt</th>
                    <th className="py-3 px-3 text-center">Live Sync</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredExpenses.map((exp) => {
                    const attachmentCount = Array.isArray(exp.receipt_attachments)
                      ? exp.receipt_attachments.length
                      : 0;
                    const hasReceipt = Boolean(
                      exp.receipt_image_path || exp.drive_file_url || attachmentCount > 0
                    );
                    const isOwner = user?.id === exp.user_id;
                    const canEdit = isAdmin || isOwner;
                    const linkedProjects = getExpenseProjects(exp, projects);

                    return (
                      <tr
                        key={exp.id}
                        className="hover:bg-slate-800/40 transition-colors text-slate-200"
                      >
                        <td className="py-3 px-4 font-mono font-medium text-sky-400 whitespace-nowrap">
                          {exp.receipt_code}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-white">{formatDate(exp.expense_date)}</div>
                          <div className="text-[10px] text-slate-500">
                            {formatTime12(exp.expense_time)}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-medium text-slate-300">
                          {exp.company?.code || 'CO'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-300">
                          {exp.user?.full_name || 'Member'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex flex-col gap-1 items-start">
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700/60">
                              {exp.category}
                            </span>
                            {exp.sub_category && (
                              <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 text-[10px]">
                                {exp.sub_category}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-400">
                          {exp.payment_type}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-400">
                          <div>{exp.paid_from}</div>
                          {exp.reimbursement_status === 'reimbursed' && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                              Reimbursed
                            </span>
                          )}
                          {exp.reimbursement_status === 'partial' && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-semibold">
                              Partial {formatINR(exp.reimbursed_amount || 0)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 max-w-xs">
                          <div className="font-medium text-white truncate">{exp.description}</div>
                          {exp.merchant_or_payee && (
                            <div className="text-[11px] text-slate-400 truncate">
                              To: {exp.merchant_or_payee}
                            </div>
                          )}
                          {linkedProjects.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {linkedProjects.map((proj) => (
                                <span
                                  key={proj.id}
                                  className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/30 text-[10px]"
                                >
                                  {proj.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                          {formatINR(exp.amount)}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {hasReceipt ? (
                            <button
                              onClick={() => setPreviewExpense(exp)}
                              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-medium hover:underline"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {attachmentCount > 1 ? `View (${attachmentCount})` : 'View'}
                            </button>
                          ) : (
                            <span className="text-slate-500">Cash / No file</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {exp.sync_status === 'synced' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="w-3 h-3" />
                              Synced
                            </span>
                          ) : exp.sync_status === 'pending' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                              <Clock className="w-3 h-3 animate-spin" />
                              Pending
                            </span>
                          ) : (
                            <button
                              onClick={() => handleRetrySync(exp)}
                              disabled={retryingId === exp.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 transition-colors"
                              title={exp.sync_error || 'Sync failed, click to retry'}
                            >
                              <RotateCw
                                className={`w-3 h-3 ${retryingId === exp.id ? 'animate-spin' : ''}`}
                              />
                              Retry
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setChattingExpense(exp)}
                              className="p-1 rounded text-sky-400 hover:text-sky-300 transition-colors"
                              title="Chat & Attach Proofs"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                            {(canManageReimbursements ||
                              (isOwner &&
                                (exp.review_status === 'disapproved' ||
                                  exp.review_status === 'resubmitted'))) && (
                              <button
                                onClick={() => setClarifyingExpense(exp)}
                                className={`p-1 rounded transition-colors ${
                                  exp.review_status === 'disapproved'
                                    ? 'text-rose-400 hover:text-rose-300'
                                    : 'text-amber-400 hover:text-amber-300'
                                }`}
                                title="Disapprove / Proof Clarification"
                              >
                                <MessageSquareWarning className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                onClick={() => setEditingExpense(exp)}
                                className="p-1 rounded text-slate-400 hover:text-white transition-colors"
                                title="Edit"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                onClick={() => handleDelete(exp)}
                                disabled={isDeletingId === exp.id}
                                className="p-1 rounded text-slate-400 hover:text-rose-400 transition-colors"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modals */}
      <ExpenseModal
        expense={editingExpense}
        companies={companies}
        projects={projects}
        categories={categories}
        onClose={() => setEditingExpense(null)}
        onSaved={onRefresh}
      />

      <ReceiptPreviewModal
        expense={previewExpense}
        onClose={() => setPreviewExpense(null)}
      />

      <ExpenseClarificationModal
        expense={clarifyingExpense}
        onClose={() => setClarifyingExpense(null)}
        onUpdated={onRefresh}
      />

      <ExpenseChatModal
        expense={chattingExpense}
        onClose={() => setChattingExpense(null)}
        onUpdated={onRefresh}
      />
    </div>
  );
};
