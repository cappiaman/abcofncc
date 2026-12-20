// ==============================================================================
// REIMBURSEMENT SETTLEMENT PANEL (Admin & Secondary Admin)
// - View owed amounts by team member (Gourav, etc.) or partner/worker/labor
// - Select individual or multiple pending expenses to settle
// - View ALL attached screenshots inline & fullscreen per expense
// - Attach payout payment slip, approve settlement, archive slip to Drive
// - Generate CA-ready itemized PDF with all screenshots & notify recipient
// ==============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  Company,
  DEFAULT_COMPANIES,
  Expense,
  PAID_FROM_SOURCES,
  PAYMENT_METHODS,
  Profile,
  ReceiptAttachment,
  RecipientCategoryLabel,
  Reimbursement,
} from '../../types';
import {
  getNextReimbursementCode,
  getReceiptImageUrl,
  supabase,
  triggerReimbursementSlipArchive,
  uploadReceiptFile,
} from '../../lib/supabase';
import { compressReceiptImage } from '../../lib/imageCompression';
import { formatDate, formatINR, formatTime12, getTodayDateStr } from '../../lib/utils';
import {
  generateReimbursementPdf,
  getExpenseAttachments,
} from '../../lib/reimbursementPdf';
import {
  BadgeIndianRupee,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileDown,
  History,
  Images,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';

interface ReimbursementPanelProps {
  expenses: Expense[];
  companies: Company[];
  reimbursements: Reimbursement[];
  onRefresh: () => void;
  selectedCompanyId?: string;
}

const RECIPIENT_CATEGORIES: RecipientCategoryLabel[] = [
  'Team Member',
  'Partner',
  'Worker / Labor',
  'Client',
  'Vendor',
];

function getAttachmentPreviewUrl(att: ReceiptAttachment): string {
  if (att.path) return getReceiptImageUrl(att.path);
  if (att.drive_file_id) return `https://drive.google.com/thumbnail?id=${att.drive_file_id}&sz=w800`;
  return '';
}

export const ReimbursementPanel: React.FC<ReimbursementPanelProps> = ({
  expenses,
  companies,
  reimbursements,
  onRefresh,
  selectedCompanyId,
}) => {
  const { user, profile } = useAuth();
  const effectiveCompanies = companies && companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const [subTab, setSubTab] = useState<'settle' | 'history'>('settle');
  const [profiles, setProfiles] = useState<Profile[]>([]);

  // Filters & Selection
  const [companyFilter, setCompanyFilter] = useState<string>(selectedCompanyId || '');
  const [personFilter, setPersonFilter] = useState<string>('all'); // 'all' or user_id
  const [includeCompanyPaid, setIncludeCompanyPaid] = useState<boolean>(false);
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<string[]>([]);

  // Settlement Form
  const [recipientType, setRecipientType] = useState<RecipientCategoryLabel>('Team Member');
  const [recipientName, setRecipientName] = useState<string>('');
  const [recipientUserId, setRecipientUserId] = useState<string>('');
  const [recipientEmail, setRecipientEmail] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>(getTodayDateStr());
  const [paymentMethod, setPaymentMethod] = useState<string>('Bank Transfer');
  const [paidFrom, setPaidFrom] = useState<string>('Company Account');
  const [paymentRef, setPaymentRef] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string>('');
  const slipInputRef = useRef<HTMLInputElement>(null);

  // Action State
  const [isSettling, setIsSettling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSettled, setLastSettled] = useState<{
    reimbursement: Reimbursement;
    expenses: Expense[];
    slipLocalUrl?: string;
  } | null>(null);
  const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);

  // Lightbox Gallery for inspecting ALL screenshots per expense or payout slip
  const [galleryState, setGalleryState] = useState<{
    title: string;
    subtitle: string;
    items: ReceiptAttachment[];
    index: number;
  } | null>(null);

  // Load approved team profiles so we can pick people even by profile
  useEffect(() => {
    supabase
      .from('profiles')
      .select('*')
      .eq('status', 'approved')
      .order('full_name')
      .then(({ data }) => {
        if (data) setProfiles(data as Profile[]);
      });
  }, []);

  useEffect(() => {
    setCompanyFilter(selectedCompanyId || '');
  }, [selectedCompanyId]);

  // All unsettled reimbursable expenses
  const unsettledExpenses = useMemo(() => {
    return expenses.filter((exp) => {
      if (exp.reimbursement_status === 'reimbursed' || exp.reimbursement_id) return false;
      if (companyFilter && exp.company_id !== companyFilter) return false;
      if (!includeCompanyPaid) {
        return exp.paid_from === 'Personal Account' || exp.paid_from === 'Personal Cash';
      }
      return true;
    });
  }, [expenses, companyFilter, includeCompanyPaid]);

  // Group owed reimbursement summary by team member
  const peopleOwed = useMemo(() => {
    const map: Record<
      string,
      { userId: string; name: string; email: string; total: number; count: number; latestDate: string }
    > = {};

    unsettledExpenses.forEach((exp) => {
      const uid = exp.user_id;
      const prof = profiles.find((p) => p.id === uid);
      const name = prof?.full_name || exp.user?.full_name || 'Team Member';
      const email = prof?.email || exp.user?.email || '';
      if (!map[uid]) {
        map[uid] = {
          userId: uid,
          name,
          email,
          total: 0,
          count: 0,
          latestDate: exp.expense_date,
        };
      }
      map[uid].total += Number(exp.amount);
      map[uid].count += 1;
      if (exp.expense_date > map[uid].latestDate) {
        map[uid].latestDate = exp.expense_date;
      }
    });

    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [unsettledExpenses, profiles]);

  // Filtered expenses for the currently selected person
  const visibleUnsettledExpenses = useMemo(() => {
    if (personFilter === 'all') return unsettledExpenses;
    return unsettledExpenses.filter((e) => e.user_id === personFilter);
  }, [unsettledExpenses, personFilter]);

  // Sync recipient fields when selecting a person filter
  const handleSelectPerson = (targetUserId: string) => {
    setPersonFilter(targetUserId);
    setSelectedExpenseIds([]);
    if (targetUserId === 'all') {
      setRecipientUserId('');
      setRecipientName('');
      setRecipientEmail('');
      return;
    }
    const person = peopleOwed.find((p) => p.userId === targetUserId);
    const prof = profiles.find((p) => p.id === targetUserId);
    setRecipientType('Team Member');
    setRecipientUserId(targetUserId);
    setRecipientName(person?.name || prof?.full_name || '');
    setRecipientEmail(person?.email || prof?.email || '');
  };

  const selectedExpenses = useMemo(() => {
    const idSet = new Set(selectedExpenseIds);
    return visibleUnsettledExpenses.filter((e) => idSet.has(e.id));
  }, [visibleUnsettledExpenses, selectedExpenseIds]);

  const selectedTotal = useMemo(
    () => selectedExpenses.reduce((sum, e) => sum + Number(e.amount), 0),
    [selectedExpenses]
  );

  const toggleExpense = (id: string) => {
    setSelectedExpenseIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    if (selectedExpenseIds.length === visibleUnsettledExpenses.length) {
      setSelectedExpenseIds([]);
    } else {
      const ids = visibleUnsettledExpenses.map((e) => e.id);
      setSelectedExpenseIds(ids);
      // Auto-fill recipient if all visible expenses belong to one team member
      const uniqueUsers = Array.from(new Set(visibleUnsettledExpenses.map((e) => e.user_id)));
      if (uniqueUsers.length === 1 && !recipientName.trim()) {
        const uid = uniqueUsers[0];
        const match = peopleOwed.find((p) => p.userId === uid);
        if (match) {
          setRecipientUserId(uid);
          setRecipientName(match.name);
          setRecipientEmail(match.email);
        }
      }
    }
  };

  const handleSlipSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    const compressed = await compressReceiptImage(file);
    setSlipFile(compressed);
    setSlipPreviewUrl(URL.createObjectURL(compressed));
    e.target.value = '';
  };

  const handleClearSlip = () => {
    if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    setSlipFile(null);
    setSlipPreviewUrl('');
  };

  const handleApproveAndSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('You must be signed in.');
      return;
    }
    if (selectedExpenses.length === 0) {
      setErrorMsg('Select at least one pending expense to reimburse.');
      return;
    }
    const finalRecipientName = recipientName.trim();
    if (!finalRecipientName) {
      setErrorMsg('Enter the recipient name (e.g. Gaurav, worker, or partner name).');
      return;
    }
    if (!slipFile) {
      setErrorMsg('Please attach the company payout payment slip before approving.');
      return;
    }

    // Determine target company from selected expenses or active filter
    const targetCompanyId =
      companyFilter || selectedExpenses[0].company_id || effectiveCompanies[0].id;
    const companyObj =
      effectiveCompanies.find((c) => c.id === targetCompanyId) || effectiveCompanies[0];

    // Resolve recipient_user_id if one person submitted selected expenses
    const uniqueSubmitters = Array.from(new Set(selectedExpenses.map((x) => x.user_id)));
    const resolvedRecipientUserId =
      recipientUserId || (uniqueSubmitters.length === 1 ? uniqueSubmitters[0] : '');

    setIsSettling(true);
    try {
      const voucherCode = await getNextReimbursementCode(companyObj.code, paymentDate);
      const slipPath = await uploadReceiptFile(
        slipFile,
        `reimbursements/${companyObj.code}`,
        `${voucherCode}_SLIP`
      );

      const expenseIdList = selectedExpenses.map((x) => x.id);

      const { data: createdRmb, error: rmbErr } = await supabase
        .from('reimbursements')
        .insert({
          voucher_code: voucherCode,
          company_id: targetCompanyId,
          recipient_user_id: resolvedRecipientUserId || null,
          recipient_name: finalRecipientName,
          recipient_role_label: recipientType,
          recipient_email: recipientEmail.trim(),
          approved_by_user_id: user.id,
          approved_by_name: profile?.full_name || user.email || 'Admin',
          total_amount: Number(selectedTotal.toFixed(2)),
          expense_count: selectedExpenses.length,
          expense_ids: expenseIdList,
          payment_date: paymentDate,
          payment_method: paymentMethod,
          paid_from: paidFrom,
          payment_reference: paymentRef.trim(),
          notes: notes.trim(),
          payment_slip_path: slipPath,
          status: 'approved',
        })
        .select('*, company:companies(*)')
        .single();

      if (rmbErr || !createdRmb) {
        throw new Error(rmbErr?.message || 'Failed to save reimbursement voucher.');
      }

      // Mark all selected expenses as reimbursed
      const { error: updErr } = await supabase
        .from('expenses')
        .update({
          reimbursement_id: createdRmb.id,
          reimbursement_status: 'reimbursed',
          updated_at: new Date().toISOString(),
        })
        .in('id', expenseIdList);

      if (updErr) {
        throw new Error(`Voucher saved, but failed updating expenses: ${updErr.message}`);
      }

      // Notify every unique team member whose expenses were settled
      const notifyTargets = resolvedRecipientUserId
        ? [resolvedRecipientUserId]
        : uniqueSubmitters;

      if (notifyTargets.length > 0) {
        const approverDisplay = profile?.full_name || 'Admin';
        const notifRows = notifyTargets.map((uid) => ({
          recipient_user_id: uid,
          title: `Reimbursement Approved: ${formatINR(selectedTotal)} (${voucherCode})`,
          message: `${approverDisplay} settled ${selectedExpenses.length} expense${
            selectedExpenses.length > 1 ? 's' : ''
          } for ${finalRecipientName} via ${paymentMethod}${
            paymentRef.trim() ? ` (Ref: ${paymentRef.trim()})` : ''
          }.`,
          type: 'reimbursement_approved',
          related_reimbursement_id: createdRmb.id,
        }));
        await supabase.from('notifications').insert(notifRows);
      }

      // Archive payment slip in company Google Drive asynchronously & free Supabase storage
      triggerReimbursementSlipArchive(createdRmb.id);

      const slipLocalUrl = slipPreviewUrl;
      setLastSettled({
        reimbursement: createdRmb as Reimbursement,
        expenses: selectedExpenses,
        slipLocalUrl,
      });

      setSelectedExpenseIds([]);
      setPaymentRef('');
      setNotes('');
      setSlipFile(null);
      setSlipPreviewUrl('');
      onRefresh();
    } catch (err: any) {
      console.error('Reimbursement settlement error:', err);
      setErrorMsg(err.message || 'Failed to approve reimbursement.');
    } finally {
      setIsSettling(false);
    }
  };

  const handleDownloadPdf = async (
    rmb: Reimbursement,
    linkedExpenses: Expense[],
    slipLocalUrl?: string
  ) => {
    setGeneratingPdfId(rmb.id);
    try {
      const comp =
        effectiveCompanies.find((c) => c.id === rmb.company_id) || effectiveCompanies[0];
      await generateReimbursementPdf({
        reimbursement: rmb,
        expenses: linkedExpenses,
        company: comp,
        slipLocalPreviewUrl: slipLocalUrl,
      });
    } catch (err: any) {
      alert(`Failed to generate PDF: ${err.message}`);
    } finally {
      setGeneratingPdfId(null);
    }
  };

  const totalPendingAmount = peopleOwed.reduce((s, p) => s + p.total, 0);

  return (
    <div className="w-full min-w-0 space-y-5 pb-6">
      {/* Top Banner Header */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full fyn-blue-glow-dot shrink-0" />
            <span className="text-[11px] font-mono uppercase tracking-wider text-sky-400 font-semibold">
              Admin &amp; Secondary Admin Control
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1 flex items-center gap-2">
            <BadgeIndianRupee className="w-5 h-5 text-sky-400 shrink-0" />
            Reimbursement Settlements &amp; CA PDF
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Inspect every uploaded bill/screenshot, attach payout slip, notify team member, and export CA-ready PDF.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setSubTab('settle')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              subTab === 'settle'
                ? 'fyn-pill-active text-white'
                : 'bg-black border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Pending ({unsettledExpenses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              subTab === 'history'
                ? 'fyn-pill-active text-white'
                : 'bg-black border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Settled Vouchers ({reimbursements.length})</span>
          </button>
        </div>
      </div>

      {/* Just-Approved Success Card with 1-Click CA PDF & WhatsApp/Email Notify */}
      {lastSettled && (
        <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 border-emerald-500/40 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-white">
                  Settled {formatINR(lastSettled.reimbursement.total_amount)} for{' '}
                  {lastSettled.reimbursement.recipient_name}
                </div>
                <div className="text-xs text-slate-300 mt-0.5">
                  Voucher <span className="font-mono text-sky-400">{lastSettled.reimbursement.voucher_code}</span>{' '}
                  • In-app notification sent • Payment slip queued for Google Drive archive.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLastSettled(null)}
              className="text-xs text-slate-400 hover:text-white self-end sm:self-center"
            >
              Dismiss
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                handleDownloadPdf(
                  lastSettled.reimbursement,
                  lastSettled.expenses,
                  lastSettled.slipLocalUrl
                )
              }
              disabled={generatingPdfId === lastSettled.reimbursement.id}
              className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
            >
              {generatingPdfId === lastSettled.reimbursement.id ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>Download CA PDF (with All Screenshots)</span>
            </button>

            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Hi ${lastSettled.reimbursement.recipient_name}, your reimbursement of ${formatINR(
                  lastSettled.reimbursement.total_amount
                )} (${lastSettled.reimbursement.voucher_code}) for ${
                  lastSettled.reimbursement.expense_count
                } expense(s) has been approved and paid from ${lastSettled.reimbursement.paid_from}${
                  lastSettled.reimbursement.payment_reference
                    ? ` (Ref: ${lastSettled.reimbursement.payment_reference})`
                    : ''
                }.`
              )}`}
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Share via WhatsApp</span>
            </a>
          </div>
        </div>
      )}

      {subTab === 'settle' ? (
        <>
          {/* People Owed Cards */}
          <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  Company Owes Reimbursement To
                </h3>
                <p className="text-[11px] text-slate-400">
                  Total unsettled personal dues:{' '}
                  <span className="font-mono font-bold text-sky-300">
                    {formatINR(totalPendingAmount)}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter company"
                  value={companyFilter}
                  onChange={(e) => {
                    setCompanyFilter(e.target.value);
                    setSelectedExpenseIds([]);
                  }}
                  className="bg-black border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="">All Companies</option>
                  {effectiveCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} - {c.name}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-black border border-slate-800 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCompanyPaid}
                    onChange={(e) => {
                      setIncludeCompanyPaid(e.target.checked);
                      setSelectedExpenseIds([]);
                    }}
                    className="rounded border-slate-700 text-sky-500 focus:ring-sky-500"
                  />
                  <span>Include company-paid</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSelectPerson('all')}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all text-left ${
                  personFilter === 'all'
                    ? 'fyn-pill-active text-white'
                    : 'bg-black border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div>All Unsettled</div>
                <div className="text-[11px] font-mono text-sky-300 mt-0.5">
                  {formatINR(totalPendingAmount)} ({unsettledExpenses.length})
                </div>
              </button>

              {peopleOwed.map((person) => (
                <button
                  key={person.userId}
                  type="button"
                  onClick={() => handleSelectPerson(person.userId)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all text-left ${
                    personFilter === person.userId
                      ? 'fyn-pill-active text-white'
                      : 'bg-black border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-sky-400" />
                    <span>{person.name}</span>
                  </div>
                  <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                    Owes {formatINR(person.total)} • {person.count} {person.count === 1 ? 'bill' : 'bills'}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Selectable Pending Expenses + Inline All-Screenshots Strip */}
            <div className="lg:col-span-7 fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Pending Expenses ({visibleUnsettledExpenses.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Check expenses to include and verify every attached screenshot.
                  </p>
                </div>

                {visibleUnsettledExpenses.length > 0 && (
                  <button
                    type="button"
                    onClick={selectAllVisible}
                    className="px-3 py-1.5 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-sky-300 transition-colors"
                  >
                    {selectedExpenseIds.length === visibleUnsettledExpenses.length
                      ? 'Clear Selection'
                      : 'Select All'}
                  </button>
                )}
              </div>

              {visibleUnsettledExpenses.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                  <p className="text-sm font-semibold text-white">All caught up!</p>
                  <p className="text-xs text-slate-400">
                    No unpaid reimbursable expenses match the current filter.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleUnsettledExpenses.map((exp) => {
                    const isChecked = selectedExpenseIds.includes(exp.id);
                    const attachments = getExpenseAttachments(exp);
                    const submitterName =
                      profiles.find((p) => p.id === exp.user_id)?.full_name ||
                      exp.user?.full_name ||
                      'Member';

                    return (
                      <div
                        key={exp.id}
                        className={`rounded-xl border p-3.5 transition-all space-y-3 ${
                          isChecked
                            ? 'bg-sky-500/10 border-sky-400/50 shadow-[0_0_16px_rgba(56,189,248,0.12)]'
                            : 'bg-black/80 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            onClick={() => toggleExpense(exp.id)}
                            aria-label={`Select ${exp.receipt_code}`}
                            className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              isChecked
                                ? 'bg-sky-500 border-sky-400 text-black'
                                : 'bg-slate-900 border-slate-700 hover:border-sky-400'
                            }`}
                          >
                            {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </button>

                          <div
                            onClick={() => toggleExpense(exp.id)}
                            className="flex-1 min-w-0 cursor-pointer space-y-1"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-xs font-bold text-sky-400">
                                    {exp.receipt_code}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-semibold">
                                    {exp.company?.code || 'CO'}
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    by <strong className="text-white">{submitterName}</strong>
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {formatDate(exp.expense_date)} • {formatTime12(exp.expense_time)} •{' '}
                                  {exp.paid_from}
                                </div>
                              </div>

                              <div className="font-mono text-sm sm:text-base font-bold text-emerald-400 shrink-0">
                                {formatINR(exp.amount)}
                              </div>
                            </div>

                            <div className="text-xs text-white font-medium break-words">
                              {exp.description}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                                {exp.category}
                                {exp.sub_category ? ` / ${exp.sub_category}` : ''}
                              </span>
                              {exp.merchant_or_payee && (
                                <span>Payee: {exp.merchant_or_payee}</span>
                              )}
                              {exp.payment_id && (
                                <span className="font-mono text-slate-400">Ref: {exp.payment_id}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* ALL Uploaded Screenshots Visible Inline */}
                        {attachments.length > 0 ? (
                          <div className="pl-8 pt-2 border-t border-slate-800/80 space-y-1.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                              <Images className="w-3.5 h-3.5" />
                              <span>
                                {attachments.length}{' '}
                                {attachments.length === 1
                                  ? 'Uploaded Screenshot'
                                  : 'Uploaded Screenshots (Tap to inspect)'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {attachments.map((att, idx) => {
                                const thumbUrl = getAttachmentPreviewUrl(att);
                                return (
                                  <button
                                    key={`${exp.id}-ss-${idx}`}
                                    type="button"
                                    onClick={() =>
                                      setGalleryState({
                                        title: `${exp.receipt_code} — ${formatINR(exp.amount)}`,
                                        subtitle: `${exp.merchant_or_payee || exp.description} (${formatDate(
                                          exp.expense_date
                                        )})`,
                                        items: attachments,
                                        index: idx,
                                      })
                                    }
                                    className="group relative w-16 h-20 rounded-lg overflow-hidden border border-slate-700 hover:border-sky-400 bg-slate-900 shrink-0 transition-all"
                                    title={`Inspect Screenshot #${idx + 1}`}
                                  >
                                    {thumbUrl ? (
                                      <img
                                        src={thumbUrl}
                                        alt={`${exp.receipt_code} screenshot ${idx + 1}`}
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                    ) : (
                                      <div className="w-full h-full flex flex-col items-center justify-center p-1 text-[9px] text-sky-300">
                                        <ExternalLink className="w-3.5 h-3.5 mb-0.5" />
                                        <span>Drive</span>
                                      </div>
                                    )}
                                    <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[9px] font-mono text-white">
                                      #{idx + 1}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="pl-8 text-[10px] text-slate-500">
                            No receipt image attached (Cash / manual entry)
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Payout Form, Payment Slip Upload & CA PDF Generation */}
            <form
              onSubmit={handleApproveAndSettle}
              className="lg:col-span-5 fyn-blue-panel rounded-2xl p-4 sm:p-5 space-y-4 lg:sticky lg:top-20"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-sky-400" />
                    Approve &amp; Settle Payout
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Attach bank/UPI payment slip for {selectedExpenses.length} selected expense
                    {selectedExpenses.length === 1 ? '' : 's'}.
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Total</div>
                  <div className="font-mono text-lg font-extrabold text-sky-400">
                    {formatINR(selectedTotal)}
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Recipient Type
                  </label>
                  <select
                    value={recipientType}
                    onChange={(e) => setRecipientType(e.target.value as RecipientCategoryLabel)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {RECIPIENT_CATEGORIES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Paid To (Person Name) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Gaurav, Worker, Partner"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Link Team Profile (for Notification)
                  </label>
                  <select
                    value={recipientUserId}
                    onChange={(e) => {
                      const uid = e.target.value;
                      setRecipientUserId(uid);
                      const prof = profiles.find((p) => p.id === uid);
                      if (prof) {
                        if (!recipientName.trim()) setRecipientName(prof.full_name);
                        setRecipientEmail(prof.email);
                      }
                    }}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                  >
                    <option value="">Auto / External Recipient</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name} ({p.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Payout Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Paid From Account
                  </label>
                  <select
                    value={paidFrom}
                    onChange={(e) => setPaidFrom(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {PAID_FROM_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0 sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Payout UTR / Transaction Reference
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. NEFT / IMPS / UPI Reference No."
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono text-white placeholder-slate-500"
                  />
                </div>

                <div className="min-w-0 sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Notes for CA / Recipient (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Settled Nov/Dec travel & supplies bills"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500"
                  />
                </div>
              </div>

              {/* Payment Slip Upload */}
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-sky-400" />
                  Company Payout Payment Slip *
                </label>
                <input
                  ref={slipInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleSlipSelected}
                  className="hidden"
                />

                {slipPreviewUrl ? (
                  <div className="relative rounded-xl border border-sky-400/40 bg-black p-2 flex items-center gap-3">
                    <img
                      src={slipPreviewUrl}
                      alt="Payout slip preview"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-700 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">
                        {slipFile?.name || 'Payment slip attached'}
                      </div>
                      <div className="text-[11px] text-emerald-400">
                        Ready to attach to settlement &amp; CA PDF
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSlip}
                      className="p-1.5 rounded-lg bg-slate-900 text-slate-400 hover:text-rose-400"
                      aria-label="Remove payment slip"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => slipInputRef.current?.click()}
                    className="w-full py-4 px-3 rounded-xl border border-dashed border-sky-500/40 bg-black/60 hover:bg-sky-500/10 text-xs text-sky-300 font-semibold flex items-center justify-center gap-2 transition-all"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Bank / UPI Payment Slip Screenshot</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={isSettling || selectedExpenses.length === 0 || !slipFile}
                className="w-full py-3 px-4 rounded-xl fyn-btn-primary text-xs sm:text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                {isSettling ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Approving Settlement &amp; Notifying...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Approve Settlement ({formatINR(selectedTotal)}) &amp; Notify
                    </span>
                  </>
                )}
              </button>
            </form>
          </div>
        </>
      ) : (
        /* Settled History & CA PDF Download Tab */
        <div className="space-y-3">
          {reimbursements.length === 0 ? (
            <div className="fyn-glass-card rounded-2xl p-10 text-center text-slate-400 text-sm">
              No reimbursement vouchers settled yet.
            </div>
          ) : (
            reimbursements.map((rmb) => {
              const rmbIdSet = new Set(rmb.expense_ids || []);
              const linkedExpenses = expenses.filter(
                (e) => e.reimbursement_id === rmb.id || rmbIdSet.has(e.id)
              );
              const comp = effectiveCompanies.find((c) => c.id === rmb.company_id);

              return (
                <div
                  key={rmb.id}
                  className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-sky-400">
                          {rmb.voucher_code}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold fyn-pill-active">
                          SETTLED
                        </span>
                        {comp && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Building2 className="w-3 h-3" />
                            {comp.code}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-white">
                        Paid {formatINR(rmb.total_amount)} to {rmb.recipient_name}{' '}
                        <span className="text-xs font-normal text-slate-400">
                          ({rmb.recipient_role_label})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {formatDate(rmb.payment_date)}
                        </span>
                        <span>• {rmb.payment_method}</span>
                        <span>• From: {rmb.paid_from}</span>
                        {rmb.payment_reference && (
                          <span className="font-mono text-sky-300">
                            • UTR: {rmb.payment_reference}
                          </span>
                        )}
                        <span>• Approved by {rmb.approved_by_name}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(rmb.payment_slip_drive_url || rmb.payment_slip_path) && (
                        <button
                          type="button"
                          onClick={() =>
                            setGalleryState({
                              title: `Payout Slip — ${rmb.voucher_code}`,
                              subtitle: `Paid ${formatINR(rmb.total_amount)} to ${rmb.recipient_name}`,
                              items: [
                                {
                                  path: rmb.payment_slip_path,
                                  drive_file_id: rmb.payment_slip_drive_id,
                                  drive_file_url: rmb.payment_slip_drive_url,
                                  name: rmb.voucher_code,
                                },
                              ],
                              index: 0,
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
                        <span>Download CA PDF</span>
                      </button>
                    </div>
                  </div>

                  {linkedExpenses.length > 0 && (
                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-1.5 text-[11px]">
                      {linkedExpenses.map((exp) => (
                        <span
                          key={exp.id}
                          className="px-2 py-0.5 rounded-lg bg-black border border-slate-800 text-slate-300 font-mono"
                        >
                          {exp.receipt_code}: {formatINR(exp.amount)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Fullscreen Lightbox for Multi-Screenshot / Slip Inspection */}
      {galleryState && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-2xl fyn-blue-panel rounded-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between gap-2 p-4 border-b border-slate-800">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-white truncate">{galleryState.title}</h4>
                <p className="text-xs text-slate-400 truncate">{galleryState.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setGalleryState(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {galleryState.items.length > 1 && (
              <div className="px-4 py-2 bg-black/80 border-b border-slate-800 flex items-center gap-2 overflow-x-auto">
                {galleryState.items.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setGalleryState({ ...galleryState, index: idx })}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold shrink-0 ${
                      idx === galleryState.index
                        ? 'fyn-pill-active text-white'
                        : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    Screenshot #{idx + 1}
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-auto p-4 bg-black flex items-center justify-center min-h-[280px] relative">
              {(() => {
                const current = galleryState.items[galleryState.index];
                const imgUrl = current ? getAttachmentPreviewUrl(current) : '';
                if (imgUrl) {
                  return (
                    <img
                      src={imgUrl}
                      alt={`Screenshot ${galleryState.index + 1}`}
                      className="max-w-full max-h-[60vh] object-contain rounded-lg"
                    />
                  );
                }
                return (
                  <p className="text-xs text-slate-400">Preview unavailable — open in Google Drive.</p>
                );
              })()}
            </div>

            <div className="p-3.5 border-t border-slate-800 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                {galleryState.items.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setGalleryState({
                          ...galleryState,
                          index:
                            (galleryState.index - 1 + galleryState.items.length) %
                            galleryState.items.length,
                        })
                      }
                      className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-200 hover:border-sky-400"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setGalleryState({
                          ...galleryState,
                          index: (galleryState.index + 1) % galleryState.items.length,
                        })
                      }
                      className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-200 hover:border-sky-400"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <span className="text-slate-400">
                  Photo {galleryState.index + 1} of {galleryState.items.length}
                </span>
              </div>

              {galleryState.items[galleryState.index]?.drive_file_url && (
                <a
                  href={galleryState.items[galleryState.index].drive_file_url}
                  target="_blank"
                  rel="noreferrer"
                  className="fyn-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Google Drive</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
