// ==============================================================================
// ADMIN DASHBOARD
// 1. User Approval & Role Management (Pending, Approved, Rejected, Deactivated)
// 2. Category & Sub-Category Editor (Master Options + Quick-Edit Expenses)
// 3. Dynamic Company Management (Code, Sheet ID, Tab, Drive Folder ID)
// 4. Historical CSV Bulk Import Utility
// ==============================================================================

import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  Profile,
  Company,
  Expense,
  ExpenseCategoryConfig,
  DEFAULT_EXPENSE_CATEGORIES,
  CategoryType,
  PaymentMethod,
  PaidFromSource,
  PAYMENT_METHODS,
  PAID_FROM_SOURCES,
} from '../../types';
import { supabase, getNextReceiptCode, triggerExpenseSync } from '../../lib/supabase';
import { formatDate, formatINR } from '../../lib/utils';
import {
  Users,
  Building2,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
  Plus,
  Edit2,
  Trash2,
  Upload,
  Download,
  AlertCircle,
  RefreshCw,
  FolderSync,
  Save,
  Check,
  Tags,
  X,
  Search,
  Mail,
  Phone,
  Briefcase,
} from 'lucide-react';
import { IntegrationsPanel } from './IntegrationsPanel';
import { HrEditModal } from './HrEditModal';
import { UserPermissionsModal } from './UserPermissionsModal';
import { DocumentNumbersAndDefaultsPanel } from './DocumentNumbersPanel';
import { SalarySlipsPanel } from './SalarySlipsPanel';
import { ShieldCheck, Hash, FileText } from 'lucide-react';

export type AdminSubTab =
  | 'users'
  | 'categories'
  | 'companies'
  | 'doc_numbers'
  | 'salary_slips'
  | 'integrations'
  | 'csv';

interface AdminPanelProps {
  companies: Company[];
  categories?: ExpenseCategoryConfig[];
  expenses?: Expense[];
  initialSubTab?: AdminSubTab;
  onCompaniesChanged: () => void;
  onCategoriesChanged?: () => void;
  onExpensesChanged: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  companies,
  categories = DEFAULT_EXPENSE_CATEGORIES,
  expenses = [],
  initialSubTab,
  onCompaniesChanged,
  onCategoriesChanged,
  onExpensesChanged,
}) => {
  const { user, isAdmin, hasPermission } = useAuth();
  const canHrOnly = !isAdmin && hasPermission('hr_manage');

  const [activeTab, setActiveTab] = useState<AdminSubTab>(
    canHrOnly ? 'salary_slips' : initialSubTab || 'users'
  );

  useEffect(() => {
    if (initialSubTab) {
      setActiveTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Users State
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [userActionMsg, setUserActionMsg] = useState<string | null>(null);
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [savingPhoneId, setSavingPhoneId] = useState<string | null>(null);
  const [editingHrEmployee, setEditingHrEmployee] = useState<Profile | null>(null);
  const [editingPermsUser, setEditingPermsUser] = useState<Profile | null>(null);

  // Category & Sub-Category Editor State
  const effectiveCategories =
    categories && categories.length > 0 ? categories : DEFAULT_EXPENSE_CATEGORIES;
  const [editingCategory, setEditingCategory] = useState<{
    id?: string;
    originalName?: string;
    name: string;
    sub_categories: string[];
    sort_order: number;
    is_active: boolean;
    updateExistingExpenses: boolean;
  } | null>(null);
  const [newSubCategoryInput, setNewSubCategoryInput] = useState('');
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [categoryMsg, setCategoryMsg] = useState<string | null>(null);

  // Quick-Edit Expense Category / Sub-Category State
  const [expenseSearch, setExpenseSearch] = useState('');
  const [quickEdits, setQuickEdits] = useState<
    Record<string, { category: string; sub_category: string }>
  >({});
  const [savingExpenseId, setSavingExpenseId] = useState<string | null>(null);
  const [quickEditMsg, setQuickEditMsg] = useState<string | null>(null);

  // Company Form State
  const [editingCompany, setEditingCompany] = useState<Partial<Company> | null>(null);
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [companyMsg, setCompanyMsg] = useState<string | null>(null);

  // CSV Import State
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvRows, setCsvRows] = useState<any[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [importStatusMsg, setImportStatusMsg] = useState<string | null>(null);

  // Load profiles
  const loadProfiles = async () => {
    setIsLoadingUsers(true);
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const rows = (data as Profile[]) || [];
      setProfiles(rows);
      const drafts: Record<string, string> = {};
      rows.forEach((p) => {
        drafts[p.id] = p.phone || '';
      });
      setPhoneDrafts(drafts);
    } catch (err: any) {
      console.error('Failed to load profiles:', err);
    } finally {
      setIsLoadingUsers(false);
    }
  };

  useEffect(() => {
    loadProfiles();
  }, []);

  // Update user status
  const handleUpdateUserStatus = async (
    targetUserId: string,
    newStatus: 'approved' | 'rejected' | 'deactivated',
    newRole?: 'admin' | 'secondary_admin' | 'ca' | 'member'
  ) => {
    setUserActionMsg(null);
    try {
      const updatePayload: any = { status: newStatus };
      if (newRole) updatePayload.role = newRole;

      const { error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', targetUserId);

      if (error) throw error;

      setUserActionMsg(`User updated to ${newStatus}${newRole ? ` (${newRole})` : ''}.`);
      await loadProfiles();
    } catch (err: any) {
      setUserActionMsg(`Error: ${err.message}`);
    }
  };

  const handleSaveUserPhone = async (targetUserId: string) => {
    setSavingPhoneId(targetUserId);
    setUserActionMsg(null);
    try {
      const nextPhone = (phoneDrafts[targetUserId] || '').trim();
      const { error } = await supabase
        .from('profiles')
        .update({ phone: nextPhone })
        .eq('id', targetUserId);
      if (error) throw error;
      setUserActionMsg('Saved WhatsApp / phone number for team member.');
      await loadProfiles();
    } catch (err: any) {
      setUserActionMsg(`Error saving phone: ${err.message}`);
    } finally {
      setSavingPhoneId(null);
    }
  };

  // Category Handlers
  const handleAddSubCategoryTag = () => {
    if (!editingCategory) return;
    const trimmed = newSubCategoryInput.trim();
    if (!trimmed) return;
    if (
      editingCategory.sub_categories.some(
        (s) => s.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setNewSubCategoryInput('');
      return;
    }
    setEditingCategory({
      ...editingCategory,
      sub_categories: [...editingCategory.sub_categories, trimmed],
    });
    setNewSubCategoryInput('');
  };

  const handleRenameSubCategoryTag = (index: number, newValue: string) => {
    if (!editingCategory) return;
    const updated = [...editingCategory.sub_categories];
    updated[index] = newValue;
    setEditingCategory({ ...editingCategory, sub_categories: updated });
  };

  const handleRemoveSubCategoryTag = (index: number) => {
    if (!editingCategory) return;
    setEditingCategory({
      ...editingCategory,
      sub_categories: editingCategory.sub_categories.filter((_, idx) => idx !== index),
    });
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;

    const cleanName = editingCategory.name.trim();
    if (!cleanName) {
      setCategoryMsg('Error: Category Name is required.');
      return;
    }

    const cleanSubs = Array.from(
      new Set(
        editingCategory.sub_categories.map((s) => s.trim()).filter((s) => s.length > 0)
      )
    );

    setIsSavingCategory(true);
    setCategoryMsg(null);

    try {
      const payload = {
        name: cleanName,
        sub_categories: cleanSubs,
        sort_order: Number(editingCategory.sort_order) || 0,
        is_active: editingCategory.is_active,
      };

      const isRealUuid =
        editingCategory.id && !editingCategory.id.startsWith('cat-');

      if (isRealUuid) {
        const { error } = await supabase
          .from('expense_categories')
          .update(payload)
          .eq('id', editingCategory.id);
        if (error) throw error;

        // Cascade rename to existing expenses if category name changed
        if (
          editingCategory.updateExistingExpenses &&
          editingCategory.originalName &&
          editingCategory.originalName !== cleanName
        ) {
          const { error: cascadeErr } = await supabase
            .from('expenses')
            .update({ category: cleanName })
            .eq('category', editingCategory.originalName);
          if (cascadeErr) {
            console.warn('Category cascade update note:', cascadeErr);
          } else {
            onExpensesChanged();
          }
        }

        setCategoryMsg(`Category "${cleanName}" updated successfully.`);
      } else {
        const { error } = await supabase.from('expense_categories').insert(payload);
        if (error) throw error;
        setCategoryMsg(`Category "${cleanName}" created successfully.`);
      }

      setEditingCategory(null);
      setNewSubCategoryInput('');
      onCategoriesChanged?.();
    } catch (err: any) {
      setCategoryMsg(`Error saving category: ${err.message}`);
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (cat: ExpenseCategoryConfig) => {
    if (cat.id.startsWith('cat-')) {
      setCategoryMsg('Refresh categories from database before deleting.');
      return;
    }
    const ok = window.confirm(
      `Delete category "${cat.name}"? Existing expenses keeping this name will remain untouched.`
    );
    if (!ok) return;

    try {
      const { error } = await supabase
        .from('expense_categories')
        .delete()
        .eq('id', cat.id);
      if (error) throw error;
      setCategoryMsg(`Category "${cat.name}" deleted.`);
      onCategoriesChanged?.();
    } catch (err: any) {
      setCategoryMsg(`Error deleting category: ${err.message}`);
    }
  };

  // Quick-Edit Expense Category & Sub-Category inline
  const handleQuickEditChange = (
    expense: Expense,
    field: 'category' | 'sub_category',
    value: string
  ) => {
    setQuickEdits((prev) => {
      const current = prev[expense.id] || {
        category: expense.category,
        sub_category: expense.sub_category || '',
      };
      if (field === 'category') {
        const matched = effectiveCategories.find((c) => c.name === value);
        return {
          ...prev,
          [expense.id]: {
            category: value,
            sub_category: matched?.sub_categories?.[0] || '',
          },
        };
      }
      return {
        ...prev,
        [expense.id]: {
          ...current,
          sub_category: value,
        },
      };
    });
  };

  const handleSaveExpenseCategory = async (expense: Expense) => {
    const edited = quickEdits[expense.id];
    if (!edited) return;

    setSavingExpenseId(expense.id);
    setQuickEditMsg(null);

    try {
      const { error } = await supabase
        .from('expenses')
        .update({
          category: edited.category,
          sub_category: edited.sub_category.trim(),
          sync_status: 'pending',
          updated_at: new Date().toISOString(),
        })
        .eq('id', expense.id);

      if (error) throw error;

      triggerExpenseSync(expense.id);
      setQuickEditMsg(
        `Updated ${expense.receipt_code} to ${edited.category}${edited.sub_category ? ` (${edited.sub_category})` : ''} & synced to Sheets.`
      );
      setQuickEdits((prev) => {
        const copy = { ...prev };
        delete copy[expense.id];
        return copy;
      });
      onExpensesChanged();
    } catch (err: any) {
      setQuickEditMsg(`Error updating ${expense.receipt_code}: ${err.message}`);
    } finally {
      setSavingExpenseId(null);
    }
  };

  // Save / Update Company
  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompany) return;

    if (!editingCompany.name?.trim() || !editingCompany.code?.trim()) {
      alert('Company Name and Code (e.g. CO1, CO2, CO3) are required.');
      return;
    }

    setIsSavingCompany(true);
    setCompanyMsg(null);

    try {
      const payload = {
        name: editingCompany.name.trim(),
        code: editingCompany.code.trim().toUpperCase(),
        google_sheet_id: (editingCompany.google_sheet_id || '').trim(),
        sheet_tab_name: (editingCompany.sheet_tab_name || 'Expenses').trim(),
        google_drive_folder_id: (editingCompany.google_drive_folder_id || '').trim(),
        ca_name: (editingCompany.ca_name || '').trim(),
        ca_email: (editingCompany.ca_email || '').trim(),
        ca_phone: (editingCompany.ca_phone || '').trim(),
        is_active: editingCompany.is_active ?? true,
      };

      if (editingCompany.id) {
        const { error } = await supabase
          .from('companies')
          .update(payload)
          .eq('id', editingCompany.id);
        if (error) throw error;
        setCompanyMsg('Company updated successfully.');
      } else {
        const { error } = await supabase.from('companies').insert(payload);
        if (error) throw error;
        setCompanyMsg('New company added successfully.');
      }

      setEditingCompany(null);
      onCompaniesChanged();
    } catch (err: any) {
      setCompanyMsg(`Error saving company: ${err.message}`);
    } finally {
      setIsSavingCompany(false);
    }
  };

  // CSV Template Download
  const downloadSampleCSV = () => {
    const sampleHeaders = [
      'Company Code',
      'Date (YYYY-MM-DD)',
      'Time (HH:MM)',
      'Category',
      'Payment Type',
      'Paid From',
      'Merchant / Payee',
      'Description',
      'Payment ID / UTR',
      'Amount',
    ];

    const sampleRow = [
      'CO1',
      '2026-11-20',
      '14:30',
      'Food & Tea',
      'Paytm / UPI',
      'Personal Account',
      'Chai Point',
      'Client team refreshments',
      'UTR982348274',
      '450.00',
    ];

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [sampleHeaders.join(','), sampleRow.join(',')].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', 'historical_expenses_sample.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Parse CSV File
  const handleCSVUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setCsvFile(file);
    setImportStatusMsg(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      if (!text) return;

      const lines = text.split(/\r\n|\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        alert('CSV must contain a header and at least one data row.');
        return;
      }

      const dataRows = lines.slice(1).map((line) => {
        const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        return {
          companyCode: cols[0] || 'CO1',
          date: cols[1] || '2026-11-01',
          time: cols[2] || '12:00',
          category: (cols[3] || 'Misc') as CategoryType,
          paymentType: (cols[4] || 'Cash') as PaymentMethod,
          paidFrom: (cols[5] || 'Personal Cash') as PaidFromSource,
          merchant: cols[6] || '',
          description: cols[7] || 'Historical Expense',
          paymentId: cols[8] || '',
          amount: parseFloat(cols[9]) || 0,
        };
      });

      setCsvRows(dataRows);
    };

    reader.readAsText(file);
  };

  // Run Bulk Import
  const handleExecuteImport = async () => {
    if (!csvRows.length || !user) return;

    setIsImporting(true);
    setImportStatusMsg(null);
    setImportProgress({ current: 0, total: csvRows.length });

    let successCount = 0;
    let failCount = 0;
    const validCatNames = effectiveCategories.map((c) => c.name);

    for (let i = 0; i < csvRows.length; i++) {
      const row = csvRows[i];
      setImportProgress({ current: i + 1, total: csvRows.length });

      try {
        const comp =
          companies.find((c) => c.code.toUpperCase() === row.companyCode.toUpperCase()) ||
          companies[0];

        if (!comp) {
          failCount++;
          continue;
        }

        const receiptCode = await getNextReceiptCode(comp.code, row.date);
        const timestamp = `${row.date}T${row.time || '12:00'}:00Z`;

        const { data: newExp, error: insertError } = await supabase
          .from('expenses')
          .insert({
            receipt_code: receiptCode,
            company_id: comp.id,
            user_id: user.id,
            expense_date: row.date,
            expense_time: row.time ? `${row.time}:00` : '12:00:00',
            expense_timestamp: timestamp,
            category: validCatNames.includes(row.category) ? row.category : 'Misc',
            payment_type: PAYMENT_METHODS.includes(row.paymentType) ? row.paymentType : 'Cash',
            paid_from: PAID_FROM_SOURCES.includes(row.paidFrom) ? row.paidFrom : 'Personal Cash',
            merchant_or_payee: row.merchant || row.description,
            description: row.description || 'Imported Expense',
            payment_id: row.paymentId || '',
            amount: row.amount,
            sync_status: 'pending',
          })
          .select()
          .single();

        if (insertError || !newExp) {
          failCount++;
        } else {
          successCount++;
          triggerExpenseSync(newExp.id);
        }
      } catch (err) {
        console.error('Row import error:', err);
        failCount++;
      }
    }

    setIsImporting(false);
    setImportStatusMsg(
      `CSV Import Completed! Successfully imported ${successCount} expenses (${failCount} failed). Live syncs to Google Sheets initiated.`
    );
    setCsvFile(null);
    setCsvRows([]);
    onExpensesChanged();
  };

  const filteredExpensesForQuickEdit = expenses
    .filter((exp) => {
      if (!expenseSearch.trim()) return true;
      const q = expenseSearch.toLowerCase();
      return (
        exp.receipt_code.toLowerCase().includes(q) ||
        exp.description.toLowerCase().includes(q) ||
        (exp.merchant_or_payee || '').toLowerCase().includes(q) ||
        exp.category.toLowerCase().includes(q) ||
        (exp.sub_category || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 20);

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      {/* Sub Navigation (responsive wrap for all Admin sections) */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-1.5 flex flex-wrap gap-1.5 shadow-lg">
        {isAdmin && (
          <button
            onClick={() => setActiveTab('users')}
            className={`min-w-[96px] flex-1 py-2 px-2.5 sm:px-3 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'users'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Users &amp; Access</span>
          </button>
        )}
        <button
          onClick={() => setActiveTab('salary_slips')}
          className={`min-w-[96px] flex-1 py-2 px-2.5 sm:px-3 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
            activeTab === 'salary_slips'
              ? 'bg-sky-600 text-white shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileText className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Salary Slips</span>
        </button>
        {isAdmin && (
          <button
            onClick={() => setActiveTab('doc_numbers')}
            className={`min-w-[104px] flex-1 py-2 px-2.5 sm:px-3 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'doc_numbers'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Hash className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Doc # &amp; Defaults</span>
          </button>
        )}
        <button
          onClick={() => setActiveTab('categories')}
          className={`min-w-0 py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            activeTab === 'categories'
              ? 'bg-sky-600 text-white shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Tags className="w-4 h-4 shrink-0" />
          <span className="truncate">Categories</span>
        </button>
        <button
          onClick={() => setActiveTab('companies')}
          className={`min-w-0 py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            activeTab === 'companies'
              ? 'bg-sky-600 text-white shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4 shrink-0" />
          <span className="truncate">Companies</span>
        </button>
        <button
          onClick={() => setActiveTab('integrations')}
          className={`min-w-0 py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            activeTab === 'integrations'
              ? 'bg-sky-600 text-white shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Mail className="w-4 h-4 shrink-0" />
          <span className="truncate">Outlook &amp; WA</span>
        </button>
        <button
          onClick={() => setActiveTab('csv')}
          className={`min-w-0 py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            activeTab === 'csv'
              ? 'bg-sky-600 text-white shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4 shrink-0" />
          <span className="truncate">CSV Import</span>
        </button>
      </div>

      {/* =========================================================================
          TAB 1: USER APPROVAL MANAGEMENT
         ========================================================================= */}
      {activeTab === 'users' && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Users className="w-5 h-5 text-sky-400 shrink-0" />
                <span>Team Members &amp; Approvals</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Approve new signups so team members can view &amp; log expenses.
              </p>
            </div>
            <button
              onClick={loadProfiles}
              className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsers ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {userActionMsg && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-300 text-xs">
              {userActionMsg}
            </div>
          )}

          {/* Pending Approvals Spotlight Section */}
          {profiles.filter((p) => p.status === 'pending').length > 0 && (
            <div className="p-3.5 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
                  </span>
                  <h4 className="font-bold text-white text-sm">
                    {profiles.filter((p) => p.status === 'pending').length} User
                    {profiles.filter((p) => p.status === 'pending').length > 1 ? 's' : ''} Awaiting Approval
                  </h4>
                </div>
                <span className="text-[11px] font-semibold text-amber-300 bg-amber-500/20 px-2.5 py-0.5 rounded-full border border-amber-500/30 shrink-0">
                  Action Required
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {profiles
                  .filter((p) => p.status === 'pending')
                  .map((u) => (
                    <div
                      key={u.id}
                      className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-md min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-white text-xs truncate">
                          {u.full_name}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          {u.email}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Signed up: {formatDate(u.created_at)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleUpdateUserStatus(u.id, 'approved', 'member')}
                          className="py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-all shadow-md active:scale-95 flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          onClick={() => handleUpdateUserStatus(u.id, 'rejected')}
                          className="py-1.5 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-600 text-rose-300 hover:text-white font-semibold text-xs transition-all active:scale-95 flex items-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Mobile User Cards */}
          <div className="space-y-3 md:hidden">
            {profiles.map((p) => {
              const isCurrentUser = p.id === user?.id;
              return (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5 min-w-0"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <div className="font-semibold text-white text-xs truncate">
                        {p.full_name}{' '}
                        {isCurrentUser && <span className="text-sky-400 font-normal">(You)</span>}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">{p.email}</div>
                      <div className="flex items-center gap-1.5 mt-1.5">
                        <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                        <input
                          type="text"
                          value={phoneDrafts[p.id] ?? p.phone ?? ''}
                          onChange={(e) =>
                            setPhoneDrafts({ ...phoneDrafts, [p.id]: e.target.value })
                          }
                          placeholder="WhatsApp +91..."
                          className="w-36 bg-black border border-slate-800 rounded-lg px-2 py-1 text-[11px] font-mono text-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveUserPhone(p.id)}
                          disabled={savingPhoneId === p.id}
                          className="px-2 py-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold"
                        >
                          {savingPhoneId === p.id ? '...' : 'Save'}
                        </button>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 ${
                        p.role === 'admin'
                          ? 'fyn-pill-active text-sky-300'
                          : p.role === 'secondary_admin'
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-400/40'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {p.role === 'secondary_admin' ? 'Secondary Admin' : p.role}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-slate-800/80">
                    <div>
                      {p.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                        </span>
                      ) : p.status === 'pending' ? (
                        <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                          <AlertCircle className="w-3.5 h-3.5" /> Pending
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                          <XCircle className="w-3.5 h-3.5" /> {p.status}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingHrEmployee(p)}
                        className="py-1 px-2 rounded-lg bg-slate-900 border border-sky-500/40 text-sky-300 font-medium text-[11px] inline-flex items-center gap-1"
                      >
                        <Briefcase className="w-3 h-3" />
                        <span>HR</span>
                      </button>
                      {!isCurrentUser && isAdmin && (
                        <button
                          type="button"
                          onClick={() => setEditingPermsUser(p)}
                          className="py-1 px-2 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-medium text-[11px] inline-flex items-center gap-1"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>Access</span>
                        </button>
                      )}
                      {!isCurrentUser && (
                        <>
                        {p.status === 'pending' && (
                          <>
                            <button
                              onClick={() => handleUpdateUserStatus(p.id, 'approved', 'member')}
                              className="py-1 px-2.5 rounded-lg bg-emerald-600 text-white font-medium text-[11px]"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleUpdateUserStatus(p.id, 'rejected')}
                              className="py-1 px-2.5 rounded-lg bg-rose-500/20 text-rose-300 font-medium text-[11px]"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {p.status === 'approved' && (
                          <select
                            aria-label={`Change role for ${p.full_name}`}
                            value={p.role}
                            onChange={(e) =>
                              handleUpdateUserStatus(
                                p.id,
                                'approved',
                                e.target.value as 'admin' | 'secondary_admin' | 'member'
                              )
                            }
                            className="py-1 px-2 rounded-lg bg-slate-950 border border-slate-700 text-sky-300 text-[11px] font-medium"
                          >
                            <option value="member">Member</option>
                            <option value="secondary_admin">Secondary Admin</option>
                            <option value="admin">Primary Admin</option>
                          </select>
                        )}
                        {p.status === 'approved' && (
                          <button
                            onClick={() => handleUpdateUserStatus(p.id, 'deactivated')}
                            className="py-1 px-2 rounded-lg bg-slate-800 text-rose-400 text-[11px]"
                          >
                            Deactivate
                          </button>
                        )}
                        {p.status !== 'approved' && p.status !== 'pending' && (
                          <button
                            onClick={() => handleUpdateUserStatus(p.id, 'approved')}
                            className="py-1 px-2 rounded-lg bg-slate-800 text-emerald-400 text-[11px]"
                          >
                            Re-activate
                          </button>
                        )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop User Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold bg-slate-950/50">
                  <th className="py-2.5 px-3">Member</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Signed Up</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {profiles.map((p) => {
                  const isCurrentUser = p.id === user?.id;

                  return (
                    <tr key={p.id} className="hover:bg-slate-800/30 text-slate-200">
                      <td className="py-3 px-3 font-medium text-white flex items-center gap-2">
                        <span>{p.full_name}</span>
                        {isCurrentUser && (
                          <span className="text-[10px] text-sky-400 font-normal">(You)</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-400">
                        <div>{p.email}</div>
                        <div className="flex items-center gap-1.5 mt-1">
                          <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                          <input
                            type="text"
                            value={phoneDrafts[p.id] ?? p.phone ?? ''}
                            onChange={(e) =>
                              setPhoneDrafts({ ...phoneDrafts, [p.id]: e.target.value })
                            }
                            placeholder="WhatsApp +91..."
                            className="w-32 bg-black border border-slate-800 rounded-lg px-2 py-0.5 text-[11px] font-mono text-white focus:border-emerald-500 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveUserPhone(p.id)}
                            disabled={savingPhoneId === p.id}
                            className="px-2 py-0.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold"
                          >
                            {savingPhoneId === p.id ? '...' : 'Save'}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            p.role === 'admin'
                              ? 'fyn-pill-active text-sky-300'
                              : p.role === 'secondary_admin'
                              ? 'bg-sky-500/15 text-sky-300 border border-sky-400/40'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {p.role === 'secondary_admin' ? 'Secondary Admin' : p.role}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {p.status === 'approved' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-medium text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                          </span>
                        ) : p.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 text-amber-400 font-medium text-[11px]">
                            <AlertCircle className="w-3.5 h-3.5" /> Pending Approval
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-400 font-medium text-[11px]">
                            <XCircle className="w-3.5 h-3.5" /> {p.status}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-400">
                        <div>{formatDate(p.joining_date || p.created_at)}</div>
                        {(p.employee_code || p.designation) && (
                          <div className="text-[10px] text-sky-400 truncate max-w-[140px]">
                            {[p.employee_code, p.designation].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingHrEmployee(p)}
                            className="py-1 px-2 rounded-lg bg-slate-950 border border-sky-500/40 hover:border-sky-400 text-sky-300 text-[11px] font-medium inline-flex items-center gap-1"
                            title="Edit HR Record & Joining Date"
                          >
                            <Briefcase className="w-3 h-3" />
                            <span>HR</span>
                          </button>
                          {!isCurrentUser ? (
                            <>
                            {p.status === 'pending' && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => handleUpdateUserStatus(p.id, 'approved', 'member')}
                                  className="py-1 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[11px] transition-colors"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={() => handleUpdateUserStatus(p.id, 'rejected')}
                                  className="py-1 px-2 rounded-lg bg-rose-500/20 hover:bg-rose-600 text-rose-300 hover:text-white font-medium text-[11px] transition-colors"
                                >
                                  Reject
                                </button>
                              </div>
                            )}

                            {p.status === 'approved' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setEditingPermsUser(p)}
                                  className="py-1 px-2 rounded-lg bg-emerald-500/15 border border-emerald-500/40 hover:border-emerald-400 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1"
                                  title="Configure exact feature access for this user"
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>Access</span>
                                </button>
                                <select
                                  aria-label={`Change role for ${p.full_name}`}
                                  value={p.role}
                                  onChange={(e) =>
                                    handleUpdateUserStatus(
                                      p.id,
                                      'approved',
                                      e.target.value as 'admin' | 'secondary_admin' | 'ca' | 'member'
                                    )
                                  }
                                  className="py-1 px-2 rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 text-sky-300 text-[11px] font-medium transition-colors"
                                >
                                  <option value="member">Worker / Member</option>
                                  <option value="ca">CA</option>
                                  <option value="secondary_admin">Secondary Admin</option>
                                  <option value="admin">Primary Admin</option>
                                </select>
                              </>
                            )}

                            {p.status === 'approved' && (
                              <button
                                onClick={() => handleUpdateUserStatus(p.id, 'deactivated')}
                                className="py-1 px-2 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 text-[11px] transition-colors"
                              >
                                Deactivate
                              </button>
                            )}

                            {p.status !== 'approved' && p.status !== 'pending' && (
                              <button
                                onClick={() => handleUpdateUserStatus(p.id, 'approved')}
                                className="py-1 px-2 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-emerald-400 text-[11px] transition-colors"
                              >
                                Re-activate
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-500 text-[11px]">Admin</span>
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
      )}

      {/* =========================================================================
          TAB 2: EXPENSE CATEGORY & SUB-CATEGORY EDITOR
         ========================================================================= */}
      {activeTab === 'categories' && (
        <div className="space-y-6">
          {/* Header Bar */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Tags className="w-5 h-5 text-sky-400 shrink-0" />
                <span>Expense Categories &amp; Sub-Categories</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Customize category lists, edit sub-categories, or re-categorize logged expenses directly.
              </p>
            </div>
            <button
              onClick={() => {
                setCategoryMsg(null);
                setNewSubCategoryInput('');
                setEditingCategory({
                  name: '',
                  sub_categories: [],
                  sort_order: effectiveCategories.length + 1,
                  is_active: true,
                  updateExistingExpenses: true,
                });
              }}
              className="py-2 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-sky-600/20 transition-all shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Category
            </button>
          </div>

          {categoryMsg && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-300 text-xs">
              {categoryMsg}
            </div>
          )}

          {/* Create / Edit Category Form */}
          {editingCategory && (
            <form
              onSubmit={handleSaveCategory}
              className="bg-slate-900/90 border border-sky-500/30 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold text-white text-sm">
                  {editingCategory.id ? `Edit Category: ${editingCategory.originalName}` : 'Add New Category'}
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingCategory(null)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">Category Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Logistics & Porter"
                    value={editingCategory.name}
                    onChange={(e) =>
                      setEditingCategory({ ...editingCategory, name: e.target.value })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">Display Order</label>
                  <input
                    type="number"
                    min="0"
                    value={editingCategory.sort_order}
                    onChange={(e) =>
                      setEditingCategory({
                        ...editingCategory,
                        sort_order: parseInt(e.target.value, 10) || 0,
                      })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              {/* Sub-Categories Editor */}
              <div className="space-y-2.5 text-xs">
                <label className="block text-slate-300 font-medium">
                  Sub-Categories (Edit existing or add new)
                </label>

                {editingCategory.sub_categories.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {editingCategory.sub_categories.map((sub, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="text"
                          value={sub}
                          onChange={(e) => handleRenameSubCategoryTag(idx, e.target.value)}
                          className="flex-1 min-w-0 bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-cyan-200 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveSubCategoryTag(idx)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 shrink-0"
                          title="Remove sub-category"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="text"
                    placeholder="Add sub-category (e.g. Loading Charge, Waiting, Toll)..."
                    value={newSubCategoryInput}
                    onChange={(e) => setNewSubCategoryInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddSubCategoryTag();
                      }
                    }}
                    className="flex-1 min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddSubCategoryTag}
                    className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-400 font-semibold flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingCategory.is_active}
                      onChange={(e) =>
                        setEditingCategory({ ...editingCategory, is_active: e.target.checked })
                      }
                      className="w-4 h-4 rounded text-sky-600 focus:ring-0"
                    />
                    Active Category
                  </label>

                  {editingCategory.id && (
                    <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingCategory.updateExistingExpenses}
                        onChange={(e) =>
                          setEditingCategory({
                            ...editingCategory,
                            updateExistingExpenses: e.target.checked,
                          })
                        }
                        className="w-4 h-4 rounded text-sky-600 focus:ring-0"
                      />
                      Update existing expenses if renamed
                    </label>
                  )}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setEditingCategory(null)}
                    className="py-2 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingCategory}
                    className="py-2 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold flex items-center gap-1.5 shadow-md"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSavingCategory ? 'Saving...' : 'Save Category'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Master Categories Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {effectiveCategories.map((cat) => (
              <div
                key={cat.id}
                className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 shadow-lg space-y-3 min-w-0"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-white text-sm truncate">{cat.name}</h4>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          cat.is_active
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {cat.is_active ? 'Active' : 'Hidden'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Order #{cat.sort_order} • {cat.sub_categories.length} sub-categories
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => {
                        setCategoryMsg(null);
                        setNewSubCategoryInput('');
                        setEditingCategory({
                          id: cat.id,
                          originalName: cat.name,
                          name: cat.name,
                          sub_categories: [...cat.sub_categories],
                          sort_order: cat.sort_order,
                          is_active: cat.is_active,
                          updateExistingExpenses: true,
                        });
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                      title="Edit Category & Sub-Categories"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    {!cat.id.startsWith('cat-') && (
                      <button
                        onClick={() => handleDeleteCategory(cat)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
                        title="Delete Category"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {cat.sub_categories.length > 0 ? (
                    cat.sub_categories.map((sub, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 text-[11px]"
                      >
                        {sub}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-slate-500 italic">
                      No sub-categories configured — click Edit to add
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Quick-Edit Category & Sub-Category of Logged Expenses */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-bold text-white text-sm">
                  Re-Categorize Logged Expenses (Instant Sheet Sync)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Quickly edit the Category and Sub-Category of any saved expense right here.
                </p>
              </div>
              <div className="relative w-full sm:w-64 min-w-0">
                <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-500" />
                <input
                  type="text"
                  placeholder="Filter by code, description..."
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {quickEditMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs">
                {quickEditMsg}
              </div>
            )}

            {filteredExpensesForQuickEdit.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No matching expenses found.</p>
            ) : (
              <div className="space-y-3">
                {filteredExpensesForQuickEdit.map((exp) => {
                  const currentVal = quickEdits[exp.id] || {
                    category: exp.category,
                    sub_category: exp.sub_category || '',
                  };
                  const catObj = effectiveCategories.find(
                    (c) => c.name === currentVal.category
                  );
                  const subOptions = Array.from(
                    new Set([
                      ...(catObj?.sub_categories || []),
                      ...(currentVal.sub_category ? [currentVal.sub_category] : []),
                    ])
                  );
                  const isDirty = Boolean(quickEdits[exp.id]);

                  return (
                    <div
                      key={exp.id}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-2.5 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
                        <div className="min-w-0 flex-1">
                          <span className="font-mono font-bold text-sky-400 mr-2">
                            {exp.receipt_code}
                          </span>
                          <span className="text-white font-medium break-words">
                            {exp.description}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-emerald-400 shrink-0">
                          {formatINR(exp.amount)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center text-xs">
                        <select
                          value={currentVal.category}
                          onChange={(e) =>
                            handleQuickEditChange(exp, 'category', e.target.value)
                          }
                          className="w-full min-w-0 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:outline-none focus:border-sky-500"
                        >
                          {Array.from(
                            new Set([
                              ...effectiveCategories.map((c) => c.name),
                              currentVal.category,
                            ])
                          ).map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>

                        {subOptions.length > 0 ? (
                          <select
                            value={currentVal.sub_category}
                            onChange={(e) =>
                              handleQuickEditChange(exp, 'sub_category', e.target.value)
                            }
                            className="w-full min-w-0 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-cyan-200 focus:outline-none focus:border-sky-500"
                          >
                            <option value="">No Sub-Category</option>
                            {subOptions.map((sub) => (
                              <option key={sub} value={sub}>
                                {sub}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            placeholder="Sub-category (optional)"
                            value={currentVal.sub_category}
                            onChange={(e) =>
                              handleQuickEditChange(exp, 'sub_category', e.target.value)
                            }
                            className="w-full min-w-0 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-cyan-200 focus:outline-none focus:border-sky-500"
                          />
                        )}

                        <button
                          type="button"
                          disabled={!isDirty || savingExpenseId === exp.id}
                          onClick={() => handleSaveExpenseCategory(exp)}
                          className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-semibold flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {savingExpenseId === exp.id ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              Saving...
                            </>
                          ) : (
                            <>
                              <Save className="w-3.5 h-3.5" />
                              Save &amp; Sync
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 3: DYNAMIC COMPANY MANAGEMENT
         ========================================================================= */}
      {activeTab === 'companies' && (
        <div className="space-y-6">
          {/* Top Bar */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Building2 className="w-5 h-5 text-sky-400 shrink-0" />
                <span>Company Configurations &amp; Google Links</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Each company syncs to its own Google Sheet and Google Drive folder. Add 3rd+ companies seamlessly.
              </p>
            </div>
            <button
              onClick={() =>
                setEditingCompany({
                  name: '',
                  code: `CO${companies.length + 1}`,
                  google_sheet_id: '',
                  sheet_tab_name: 'Expenses',
                  google_drive_folder_id: '',
                  is_active: true,
                })
              }
              className="py-2 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-sky-600/20 transition-all shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Company
            </button>
          </div>

          {companyMsg && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-300 text-xs">
              {companyMsg}
            </div>
          )}

          {/* Edit / Create Company Form */}
          {editingCompany && (
            <form
              onSubmit={handleSaveCompany}
              className="bg-slate-900/90 border border-sky-500/30 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4"
            >
              <h4 className="font-semibold text-white text-sm">
                {editingCompany.id ? 'Edit Company' : 'Add New Company'}
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">Company Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Gamma Logistics Pvt Ltd"
                    value={editingCompany.name || ''}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, name: e.target.value })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    Short Code (e.g. CO1, CO2, CO3) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="CO3"
                    value={editingCompany.code || ''}
                    onChange={(e) =>
                      setEditingCompany({
                        ...editingCompany,
                        code: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    Google Sheet ID
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    value={editingCompany.google_sheet_id || ''}
                    onChange={(e) =>
                      setEditingCompany({
                        ...editingCompany,
                        google_sheet_id: e.target.value,
                      })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    Sheet Tab Name
                  </label>
                  <input
                    type="text"
                    placeholder="Expenses"
                    value={editingCompany.sheet_tab_name || 'Expenses'}
                    onChange={(e) =>
                      setEditingCompany({
                        ...editingCompany,
                        sheet_tab_name: e.target.value,
                      })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    Google Drive Folder ID
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 1a2b3c4d5e6f7g8h9i0j"
                    value={editingCompany.google_drive_folder_id || ''}
                    onChange={(e) =>
                      setEditingCompany({
                        ...editingCompany,
                        google_drive_folder_id: e.target.value,
                      })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    CA / Accountant Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Sharma & Associates"
                    value={editingCompany.ca_name || ''}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, ca_name: e.target.value })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    CA Email (for Auto-Send Slips)
                  </label>
                  <input
                    type="email"
                    placeholder="ca@firm.com"
                    value={editingCompany.ca_email || ''}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, ca_email: e.target.value })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-slate-300 font-medium mb-1">
                    CA WhatsApp / Phone
                  </label>
                  <input
                    type="text"
                    placeholder="+91 98XXXXXXXX"
                    value={editingCompany.ca_phone || ''}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, ca_phone: e.target.value })
                    }
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2 sm:pt-5">
                  <input
                    type="checkbox"
                    id="isActiveComp"
                    checked={editingCompany.is_active ?? true}
                    onChange={(e) =>
                      setEditingCompany({
                        ...editingCompany,
                        is_active: e.target.checked,
                      })
                    }
                    className="w-4 h-4 rounded text-sky-600 focus:ring-0 cursor-pointer"
                  />
                  <label htmlFor="isActiveComp" className="text-slate-300 font-medium cursor-pointer">
                    Active Company
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCompany(null)}
                  className="py-2 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCompany}
                  className="py-2 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSavingCompany ? 'Saving...' : 'Save Company'}
                </button>
              </div>
            </form>
          )}

          {/* Official Blank Letterheads Download Box */}
          <div className="fyn-blue-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-white">
                Official Company Letterheads (Blank Header &amp; Footer)
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Used automatically on CA Reimbursement PDFs; download clean blank templates anytime.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <a
                href="/branding/ABC_India_NCC_Blank_Letterhead.pdf"
                download="ABC_India_NCC_Blank_Letterhead.pdf"
                className="fyn-btn-primary px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                ABC India NCC Letterhead PDF
              </a>
              <a
                href="/branding/ulpala-letterhead.png"
                download="Ulpala_Solutions_Letterhead.png"
                className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                Ulpala Letterhead
              </a>
            </div>
          </div>

          {/* Companies List Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {companies.map((c) => (
              <div
                key={c.id}
                className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-lg space-y-3 min-w-0 overflow-hidden"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="px-2 py-0.5 rounded text-xs font-bold bg-sky-500/20 text-sky-400 font-mono shrink-0">
                        {c.code}
                      </span>
                      <h4 className="font-bold text-white text-sm sm:text-base truncate">{c.name}</h4>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Receipt Code format: <span className="font-mono text-slate-300">{c.code}-YYYYMMDD-001</span>
                    </p>
                  </div>
                  <button
                    onClick={() => setEditingCompany(c)}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
                    title="Edit Company"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-slate-400 shrink-0">Google Sheet:</span>
                    <span className="font-mono text-slate-300 truncate max-w-[160px] sm:max-w-[200px]">
                      {c.google_sheet_id ? `...${c.google_sheet_id.slice(-10)}` : 'Not connected'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Sheet Tab:</span>
                    <span className="font-semibold text-slate-200">{c.sheet_tab_name || 'Expenses'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-slate-400 shrink-0">Drive Folder:</span>
                    <span className="font-mono text-slate-300 truncate max-w-[160px] sm:max-w-[200px]">
                      {c.google_drive_folder_id ? `...${c.google_drive_folder_id.slice(-10)}` : 'Not configured'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                    <span className="text-slate-400">Status:</span>
                    <span
                      className={`font-semibold ${c.is_active ? 'text-emerald-400' : 'text-slate-500'}`}
                    >
                      {c.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: DOC NUMBERS & SIGNUP DEFAULTS */}
      {activeTab === 'doc_numbers' && isAdmin && (
        <DocumentNumbersAndDefaultsPanel companies={companies} />
      )}

      {/* TAB: HR SALARY SLIPS */}
      {activeTab === 'salary_slips' && (
        <SalarySlipsPanel companies={companies} />
      )}

      {/* =========================================================================
          TAB 4: OUTLOOK & WHATSAPP INTEGRATIONS
         ========================================================================= */}
      {activeTab === 'integrations' && <IntegrationsPanel />}

      {/* =========================================================================
          TAB 5: HISTORICAL CSV BULK IMPORT
         ========================================================================= */}
      {activeTab === 'csv' && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-sky-400 shrink-0" />
                <span>Historical CSV Bulk Import</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Upload existing spreadsheets to backfill past expenses into Supabase and sync them directly to company Google Sheets.
              </p>
            </div>
            <button
              onClick={downloadSampleCSV}
              className="py-2 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-400 text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700/60 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Sample CSV
            </button>
          </div>

          {importStatusMsg && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{importStatusMsg}</span>
            </div>
          )}

          {/* Upload Area */}
          <div className="border-2 border-dashed border-slate-800 hover:border-sky-500/50 rounded-2xl p-5 sm:p-6 text-center bg-slate-950/40">
            <input
              type="file"
              accept=".csv"
              onChange={handleCSVUpload}
              className="hidden"
              id="csvInput"
            />
            <label
              htmlFor="csvInput"
              className="cursor-pointer flex flex-col items-center justify-center gap-3"
            >
              <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center">
                <Upload className="w-6 h-6" />
              </div>
              <div className="max-w-full px-2">
                <p className="text-sm font-semibold text-white break-all">
                  {csvFile ? csvFile.name : 'Choose CSV file to import'}
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Matches Company Code, Date, Category, Amount, and details
                </p>
              </div>
              <span className="py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium">
                Browse CSV File
              </span>
            </label>
          </div>

          {/* Preview Table */}
          {csvRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">
                  Loaded {csvRows.length} rows ready for import
                </span>
                <button
                  onClick={() => {
                    setCsvFile(null);
                    setCsvRows([]);
                  }}
                  className="text-rose-400 hover:underline"
                >
                  Clear
                </button>
              </div>

              <div className="overflow-x-auto max-h-60 rounded-xl border border-slate-800 bg-slate-950/60 text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-900 border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="p-2">Co</th>
                      <th className="p-2">Date</th>
                      <th className="p-2">Category</th>
                      <th className="p-2">Paid From</th>
                      <th className="p-2">Description</th>
                      <th className="p-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-slate-300">
                    {csvRows.slice(0, 10).map((r, i) => (
                      <tr key={i} className="hover:bg-slate-800/40">
                        <td className="p-2 font-mono font-bold text-sky-400">{r.companyCode}</td>
                        <td className="p-2">{r.date}</td>
                        <td className="p-2">{r.category}</td>
                        <td className="p-2">{r.paidFrom}</td>
                        <td className="p-2 truncate max-w-xs">{r.description}</td>
                        <td className="p-2 text-right font-mono text-emerald-400 font-bold">
                          ₹{r.amount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {csvRows.length > 10 && (
                <p className="text-[11px] text-slate-500">
                  Showing first 10 of {csvRows.length} rows...
                </p>
              )}

              {/* Import Progress & Action */}
              <div className="pt-2">
                {isImporting && importProgress && (
                  <div className="mb-3 space-y-1.5">
                    <div className="flex justify-between text-xs text-sky-300">
                      <span>
                        Importing row {importProgress.current} of {importProgress.total}...
                      </span>
                      <span>
                        {Math.round((importProgress.current / importProgress.total) * 100)}%
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-sky-500 transition-all"
                        style={{
                          width: `${(importProgress.current / importProgress.total) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <button
                  onClick={handleExecuteImport}
                  disabled={isImporting}
                  className="w-full py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs flex items-center justify-center gap-2 shadow-lg shadow-sky-600/25 transition-all disabled:opacity-50"
                >
                  {isImporting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Importing and Syncing to Google Sheets...
                    </>
                  ) : (
                    <>
                      <FolderSync className="w-4 h-4" />
                      Import {csvRows.length} Expenses &amp; Sync to Google Sheets
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <HrEditModal
        employee={editingHrEmployee}
        onClose={() => setEditingHrEmployee(null)}
        onSaved={loadProfiles}
      />

      <UserPermissionsModal
        targetUser={editingPermsUser}
        onClose={() => setEditingPermsUser(null)}
        onSaved={loadProfiles}
      />
    </div>
  );
};
