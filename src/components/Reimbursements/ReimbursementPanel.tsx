// ==============================================================================
// REIMBURSEMENT WORKFLOW PANEL (Admin & Secondary Admin)
// Stage 1: Review & Approve Expenses (Pending / Queried / Replied)
// Stage 2: Settle Approved & Unpaid Transactions together in one payout
// Stage 3: Already Paid by Company (Settled Vouchers + Direct Company Expenses)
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
  ReimbursementAllocation,
} from '../../types';
import { resolveAttachmentImageSrc, useDriveImages } from '../../lib/driveImages';
import {
  getNextReimbursementCode,
  supabase,
  triggerMarkReimbursedSheetRows,
  triggerReimbursementSlipArchive,
  uploadReceiptFile,
} from '../../lib/supabase';
import { compressReceiptImage } from '../../lib/imageCompression';
import { formatDate, formatINR, formatTime12, getTodayDateStr } from '../../lib/utils';
import {
  generateReimbursementPdf,
  getExpenseAttachments,
} from '../../lib/reimbursementPdf';
import { ExpenseClarificationModal } from '../Expenses/ExpenseClarificationModal';
import { ExpenseChatModal } from '../Expenses/ExpenseChatModal';
import { ReceiptPreviewModal } from '../Expenses/ReceiptPreviewModal';
import { SendVoucherModal } from './SendVoucherModal';
import { RevokeVoucherModal } from './RevokeVoucherModal';
import { EditVoucherRefModal } from './EditVoucherRefModal';
import { generateNextDocumentNumber } from '../../lib/docNumbers';
import { buildExpenseReplyUrl, notifyExpenseWhatsApp } from '../../lib/comms';
import {
  BadgeIndianRupee,
  Building2,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileDown,
  Hash,
  History,
  Images,
  Mail,
  MessageCircle,
  MessageSquare,
  MessageSquareWarning,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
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
  onOpenReimbursementHistory?: () => void;
  onOpenIntegrationsSetup?: () => void;
}

const RECIPIENT_CATEGORIES: RecipientCategoryLabel[] = [
  'Team Member',
  'Partner',
  'Worker / Labor',
  'Client',
  'Vendor',
];

function getRemainingDue(exp: Expense): number {
  return Math.max(0, Number((Number(exp.amount) - Number(exp.reimbursed_amount || 0)).toFixed(2)));
}

function sortExpensesOldestFirst(expenses: Expense[]): Expense[] {
  return [...expenses].sort((a, b) => {
    const d = (a.expense_date || '').localeCompare(b.expense_date || '');
    if (d !== 0) return d;
    const t = (a.expense_time || '').localeCompare(b.expense_time || '');
    if (t !== 0) return t;
    const c = (a.created_at || '').localeCompare(b.created_at || '');
    if (c !== 0) return c;
    return (a.receipt_code || '').localeCompare(b.receipt_code || '');
  });
}

interface RoundOffOption {
  total: number;
  count: number;
  diff: number;
  allocationMap: Record<string, number>;
  lastBillCode: string;
  lastBillAmount: number;
}

interface RoundOffResult {
  target: number;
  lower: RoundOffOption | null;
  higher: RoundOffOption | null;
  exactSplitMap: Record<string, number>;
  recommended: 'lower' | 'higher' | null;
  isExact: boolean;
}

/**
 * FIFO Whole-Bill Round-Off Allocator:
 * Selects oldest approved unpaid bills first and computes TWO clean whole-bill
 * payout options around `targetAmount` (no accidental half-paid bills!):
 *  - `lower`: largest whole-bill total <= targetAmount
 *  - `higher`: next whole-bill total > targetAmount (adding 1 more oldest bill)
 */
function computeRoundOffOptions(
  candidates: Expense[],
  targetAmount: number
): RoundOffResult {
  const sorted = sortExpensesOldestFirst(candidates).filter((e) => getRemainingDue(e) > 0);
  const runningMap: Record<string, number> = {};
  let runningTotal = 0;

  let lower: RoundOffOption | null = null;
  let higher: RoundOffOption | null = null;

  for (let i = 0; i < sorted.length; i++) {
    const exp = sorted[i];
    const due = Number(getRemainingDue(exp).toFixed(2));
    const nextTotal = Number((runningTotal + due).toFixed(2));

    if (nextTotal <= targetAmount + 0.009) {
      runningMap[exp.id] = due;
      runningTotal = nextTotal;
      lower = {
        total: runningTotal,
        count: i + 1,
        diff: Number((runningTotal - targetAmount).toFixed(2)),
        allocationMap: { ...runningMap },
        lastBillCode: exp.receipt_code,
        lastBillAmount: due,
      };
    } else {
      const higherMap = { ...runningMap, [exp.id]: due };
      higher = {
        total: nextTotal,
        count: i + 1,
        diff: Number((nextTotal - targetAmount).toFixed(2)),
        allocationMap: higherMap,
        lastBillCode: exp.receipt_code,
        lastBillAmount: due,
      };
      break;
    }
  }

  // Exact partial split fallback (only used if user explicitly taps "Split last bill")
  const exactSplitMap: Record<string, number> = {};
  let remainingToAllocate = targetAmount;
  for (const exp of sorted) {
    if (remainingToAllocate <= 0.009) break;
    const due = getRemainingDue(exp);
    const take = Math.min(due, remainingToAllocate);
    exactSplitMap[exp.id] = Number(take.toFixed(2));
    remainingToAllocate = Number((remainingToAllocate - take).toFixed(2));
  }

  const isExact = Boolean(lower && Math.abs(lower.total - targetAmount) <= 0.01);
  let recommended: 'lower' | 'higher' | null = null;
  if (lower && higher) {
    recommended =
      Math.abs(higher.total - targetAmount) < Math.abs(targetAmount - lower.total)
        ? 'higher'
        : 'lower';
  } else if (lower) {
    recommended = 'lower';
  } else if (higher) {
    recommended = 'higher';
  }

  return { target: targetAmount, lower, higher, exactSplitMap, recommended, isExact };
}

export const ReimbursementPanel: React.FC<ReimbursementPanelProps> = ({
  expenses,
  companies,
  reimbursements,
  onRefresh,
  selectedCompanyId,
  onOpenReimbursementHistory,
  onOpenIntegrationsSetup,
}) => {
  const { user, profile, hasPermission } = useAuth();
  const canEditRefs = hasPermission('edit_doc_refs');
  const effectiveCompanies = companies && companies.length > 0 ? companies : DEFAULT_COMPANIES;

  // Separate Approval Queue vs Settle Approved Queue vs Already Paid History
  const [subTab, setSubTab] = useState<'approve' | 'settle' | 'paid_history'>('settle');
  const [profiles, setProfiles] = useState<Profile[]>([]);

  // Filters & Selection
  const [companyFilter, setCompanyFilter] = useState<string>(selectedCompanyId || '');
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [includeCompanyPaid, setIncludeCompanyPaid] = useState<boolean>(false);
  const [allocationMap, setAllocationMap] = useState<Record<string, number>>({});
  const [roundOffResult, setRoundOffResult] = useState<RoundOffResult | null>(null);
  const [activeRoundOffMode, setActiveRoundOffMode] = useState<'lower' | 'higher' | 'split' | null>(null);
  const [payoutAmountInput, setPayoutAmountInput] = useState<string>('');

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
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSettled, setLastSettled] = useState<{
    reimbursement: Reimbursement;
    expenses: Expense[];
    slipLocalUrl?: string;
    sheetMarked?: number;
  } | null>(null);
  const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);

  // Lightbox + Clarification Modals
  const [galleryState, setGalleryState] = useState<{
    title: string;
    subtitle: string;
    items: ReceiptAttachment[];
    index: number;
  } | null>(null);
  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, boolean>>({});
  const [clarifyingExpense, setClarifyingExpense] = useState<Expense | null>(null);
  const [chattingExpense, setChattingExpense] = useState<Expense | null>(null);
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

  // Stage 1: Pending / Disapproved / Resubmitted expenses awaiting Admin approval
  const unapprovedExpenses = useMemo(() => {
    return expenses.filter((exp) => {
      const remaining = getRemainingDue(exp);
      if (exp.reimbursement_status === 'reimbursed' || remaining <= 0.009) return false;
      if (exp.review_status === 'approved') return false;
      if (companyFilter && exp.company_id !== companyFilter) return false;
      if (!includeCompanyPaid) {
        return exp.paid_from === 'Personal Account' || exp.paid_from === 'Personal Cash';
      }
      return true;
    });
  }, [expenses, companyFilter, includeCompanyPaid]);

  // Stage 2: STRICTLY Approved & Unpaid transactions ready to settle in batch
  const approvedUnpaidExpenses = useMemo(() => {
    return expenses.filter((exp) => {
      const remaining = getRemainingDue(exp);
      if (exp.reimbursement_status === 'reimbursed' || remaining <= 0.009) return false;
      if (exp.review_status !== 'approved') return false;
      if (companyFilter && exp.company_id !== companyFilter) return false;
      if (!includeCompanyPaid) {
        return exp.paid_from === 'Personal Account' || exp.paid_from === 'Personal Cash';
      }
      return true;
    });
  }, [expenses, companyFilter, includeCompanyPaid]);

  // Stage 3: Already Paid by Company (direct company bills + settled personal bills)
  const alreadyPaidCompanyExpenses = useMemo(() => {
    return expenses.filter((exp) => {
      if (companyFilter && exp.company_id !== companyFilter) return false;
      const isDirectCompany =
        exp.paid_from === 'Company Account' || exp.paid_from === 'Company Petty Cash';
      return isDirectCompany || exp.reimbursement_status === 'reimbursed';
    });
  }, [expenses, companyFilter]);

  const filteredReimbursements = useMemo(() => {
    if (!companyFilter) return reimbursements;
    return reimbursements.filter((r) => r.company_id === companyFilter);
  }, [reimbursements, companyFilter]);

  // Group people owed across the ACTIVE stage (`approve` or `settle`)
  const activeStageList = subTab === 'approve' ? unapprovedExpenses : approvedUnpaidExpenses;

  const peopleInStage = useMemo(() => {
    const map: Record<
      string,
      { userId: string; name: string; email: string; total: number; count: number; latestDate: string }
    > = {};

    activeStageList.forEach((exp) => {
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
      map[uid].total += getRemainingDue(exp);
      map[uid].count += 1;
      if (exp.expense_date > map[uid].latestDate) {
        map[uid].latestDate = exp.expense_date;
      }
    });

    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [activeStageList, profiles]);

  const visibleExpenses = useMemo(() => {
    const filtered =
      personFilter === 'all'
        ? activeStageList
        : activeStageList.filter((e) => e.user_id === personFilter);
    // Stage 2 (Settle Approved) sorts strictly oldest-first (FIFO) so oldest bills are settled first
    return subTab === 'settle' ? sortExpensesOldestFirst(filtered) : filtered;
  }, [activeStageList, personFilter, subTab]);

  // Preload ALL visible Google Drive images via Service-Account proxy
  const allVisibleDriveIds = useMemo(() => {
    const ids: string[] = [];
    if (subTab !== 'paid_history') {
      visibleExpenses.forEach((exp) => {
        getExpenseAttachments(exp).forEach((att) => {
          if (att.drive_file_id) ids.push(att.drive_file_id);
        });
      });
    } else {
      filteredReimbursements.forEach((r) => {
        if (r.payment_slip_drive_id) ids.push(r.payment_slip_drive_id);
      });
      alreadyPaidCompanyExpenses.slice(0, 40).forEach((exp) => {
        getExpenseAttachments(exp).forEach((att) => {
          if (att.drive_file_id) ids.push(att.drive_file_id);
        });
      });
    }
    if (galleryState) {
      galleryState.items.forEach((att) => {
        if (att.drive_file_id) ids.push(att.drive_file_id);
      });
    }
    return ids;
  }, [subTab, visibleExpenses, filteredReimbursements, alreadyPaidCompanyExpenses, galleryState]);

  const { images: driveCache, isLoading: isLoadingDriveImages } = useDriveImages(allVisibleDriveIds);

  const handleSelectPerson = (targetUserId: string) => {
    setPersonFilter(targetUserId);
    setAllocationMap({});
    setPayoutAmountInput('');
    if (targetUserId === 'all') {
      setRecipientUserId('');
      setRecipientName('');
      setRecipientEmail('');
      return;
    }
    const person = peopleInStage.find((p) => p.userId === targetUserId);
    const prof = profiles.find((p) => p.id === targetUserId);
    setRecipientType('Team Member');
    setRecipientUserId(targetUserId);
    setRecipientName(person?.name || prof?.full_name || '');
    setRecipientEmail(person?.email || prof?.email || '');
  };

  // Stage 1: Single Approve Expense (moves it into Stage 2: Settle Approved)
  const handleQuickApproveExpense = async (exp: Expense) => {
    if (!user) return;
    setApprovingId(exp.id);
    setErrorMsg(null);
    const approverName = profile?.full_name || user.email || 'Admin';
    try {
      const { error } = await supabase
        .from('expenses')
        .update({
          review_status: 'approved',
          reviewed_by: approverName,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', exp.id);

      if (error) throw error;

      await supabase.from('notifications').insert({
        recipient_user_id: exp.user_id,
        title: `Expense Approved: ${exp.receipt_code} (${formatINR(exp.amount)})`,
        message: `${approverName} approved ${exp.receipt_code} (${exp.description}). Queued for settlement payout.`,
        type: 'expense_approved',
        related_expense_id: exp.id,
      });

      notifyExpenseWhatsApp({
        expenseId: exp.id,
        recipientUserIds: [exp.user_id],
        notifyRole: 'users',
        messageText: `Expense Approved: ${exp.receipt_code} (${formatINR(
          exp.amount
        )}) approved by ${approverName} and queued for settlement.\n\nView:\n${buildExpenseReplyUrl(
          exp.id,
          'chat'
        )}`,
      });

      onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to approve expense.');
    } finally {
      setApprovingId(null);
    }
  };

  // Stage 1: Bulk Approve all visible pending/resubmitted (skips disapproved)
  const handleBulkApprove = async () => {
    if (!user) return;
    const eligible = visibleExpenses.filter((e) => e.review_status !== 'disapproved');
    if (eligible.length === 0) return;

    setIsBulkApproving(true);
    setErrorMsg(null);
    const approverName = profile?.full_name || user.email || 'Admin';
    try {
      const ids = eligible.map((e) => e.id);
      const { error } = await supabase
        .from('expenses')
        .update({
          review_status: 'approved',
          reviewed_by: approverName,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .in('id', ids);

      if (error) throw error;

      // Notify each affected user once with count
      const byUser: Record<string, Expense[]> = {};
      eligible.forEach((e) => {
        byUser[e.user_id] = byUser[e.user_id] || [];
        byUser[e.user_id].push(e);
      });
      const notifRows = Object.entries(byUser).map(([uid, list]) => {
        const sum = list.reduce((s, x) => s + Number(x.amount), 0);
        return {
          recipient_user_id: uid,
          title: `${list.length} Expense${list.length > 1 ? 's' : ''} Approved (${formatINR(sum)})`,
          message: `${approverName} cleared ${list.length} expense(s) totaling ${formatINR(
            sum
          )} for reimbursement settlement.`,
          type: 'expense_approved',
          related_expense_id: list[0].id,
        };
      });
      if (notifRows.length > 0) {
        await supabase.from('notifications').insert(notifRows);
        Object.entries(byUser).forEach(([uid, list]) => {
          const sum = list.reduce((s, x) => s + Number(x.amount), 0);
          notifyExpenseWhatsApp({
            expenseId: list[0].id,
            recipientUserIds: [uid],
            notifyRole: 'users',
            messageText: `${list.length} Expense${list.length > 1 ? 's' : ''} Approved (${formatINR(
              sum
            )}) by ${approverName} and queued for settlement.\n\nOpen ExpenseTracker:\nhttps://abcofncc.in/`,
          });
        });
      }

      onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Bulk approval failed.');
    } finally {
      setIsBulkApproving(false);
    }
  };

  // Stage 2: Settle Selection & Payout
  const selectedExpenses = useMemo(() => {
    return visibleExpenses.filter((e) => (allocationMap[e.id] || 0) > 0);
  }, [visibleExpenses, allocationMap]);

  const allocatedTotal = useMemo(
    () => Object.values(allocationMap).reduce((sum, val) => sum + Number(val || 0), 0),
    [allocationMap]
  );

  const toggleExpense = (exp: Expense) => {
    const next = { ...allocationMap };
    if ((next[exp.id] || 0) > 0) {
      delete next[exp.id];
    } else {
      next[exp.id] = getRemainingDue(exp);
    }
    setAllocationMap(next);
    const newSum = Object.values(next).reduce((s, v) => s + v, 0);
    setPayoutAmountInput(newSum > 0 ? newSum.toFixed(2) : '');
  };

  const selectAllVisibleForSettle = () => {
    if (selectedExpenses.length === visibleExpenses.length && visibleExpenses.length > 0) {
      setAllocationMap({});
      setRoundOffResult(null);
      setActiveRoundOffMode(null);
      setPayoutAmountInput('');
    } else {
      const next: Record<string, number> = {};
      visibleExpenses.forEach((exp) => {
        next[exp.id] = getRemainingDue(exp);
      });
      setAllocationMap(next);
      const newSum = Object.values(next).reduce((s, v) => s + v, 0);
      setPayoutAmountInput(newSum > 0 ? newSum.toFixed(2) : '');

      const uniqueUsers = Array.from(new Set(visibleExpenses.map((e) => e.user_id)));
      if (uniqueUsers.length === 1 && !recipientName.trim()) {
        const uid = uniqueUsers[0];
        const match = peopleInStage.find((p) => p.userId === uid);
        if (match) {
          setRecipientUserId(uid);
          setRecipientName(match.name);
          setRecipientEmail(match.email);
        }
      }
    }
  };

  const applyAllocationAndRecipient = (nextMap: Record<string, number>) => {
    setAllocationMap(nextMap);
    const pickedIds = new Set(Object.keys(nextMap));
    const pickedUsers = Array.from(
      new Set(visibleExpenses.filter((e) => pickedIds.has(e.id)).map((e) => e.user_id))
    );
    if (pickedUsers.length === 1 && !recipientName.trim()) {
      const uid = pickedUsers[0];
      const match = peopleInStage.find((p) => p.userId === uid);
      if (match) {
        setRecipientUserId(uid);
        setRecipientName(match.name);
        setRecipientEmail(match.email);
      }
    }
  };

  const handleAutoAllocate = () => {
    setErrorMsg(null);
    const amt = parseFloat(payoutAmountInput);
    if (isNaN(amt) || amt <= 0) {
      setErrorMsg('Enter the amount paid (e.g. 5000) to auto-select oldest approved bills.');
      return;
    }
    const result = computeRoundOffOptions(visibleExpenses, amt);
    setRoundOffResult(result);

    const chosenMode = result.recommended;
    setActiveRoundOffMode(chosenMode);
    if (chosenMode === 'lower' && result.lower) {
      applyAllocationAndRecipient(result.lower.allocationMap);
    } else if (chosenMode === 'higher' && result.higher) {
      applyAllocationAndRecipient(result.higher.allocationMap);
    } else {
      applyAllocationAndRecipient({});
    }
  };

  const handleChooseRoundOff = (mode: 'lower' | 'higher' | 'split') => {
    if (!roundOffResult) return;
    setActiveRoundOffMode(mode);
    if (mode === 'lower' && roundOffResult.lower) {
      applyAllocationAndRecipient(roundOffResult.lower.allocationMap);
    } else if (mode === 'higher' && roundOffResult.higher) {
      applyAllocationAndRecipient(roundOffResult.higher.allocationMap);
    } else if (mode === 'split') {
      applyAllocationAndRecipient(roundOffResult.exactSplitMap);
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

  const handleSettleApprovedTransactions = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('You must be signed in.');
      return;
    }
    if (selectedExpenses.length === 0 || allocatedTotal <= 0) {
      setErrorMsg('Select approved expenses or use Auto-Allocate before settling payment.');
      return;
    }
    const finalRecipientName = recipientName.trim();
    if (!finalRecipientName) {
      setErrorMsg('Enter the recipient name (e.g. Gaurav, worker, or partner name).');
      return;
    }
    if (!slipFile) {
      setErrorMsg('Please attach the company payout payment slip before completing settlement.');
      return;
    }

    const enteredAmt = parseFloat(payoutAmountInput);
    const finalTotalAmount = !isNaN(enteredAmt) && enteredAmt > 0 ? enteredAmt : allocatedTotal;
    if (Math.abs(finalTotalAmount - allocatedTotal) > 0.5 && allocatedTotal < finalTotalAmount) {
      setErrorMsg(
        `Entered payout (${formatINR(finalTotalAmount)}) exceeds selected bills (${formatINR(
          allocatedTotal
        )}). Click Auto-Allocate or select more bills.`
      );
      return;
    }

    const targetCompanyId =
      companyFilter || selectedExpenses[0].company_id || effectiveCompanies[0].id;
    const companyObj =
      effectiveCompanies.find((c) => c.id === targetCompanyId) || effectiveCompanies[0];

    const uniqueSubmitters = Array.from(new Set(selectedExpenses.map((x) => x.user_id)));
    const resolvedRecipientUserId =
      recipientUserId || (uniqueSubmitters.length === 1 ? uniqueSubmitters[0] : '');

    setIsSettling(true);
    try {
      const voucherCode = await getNextReimbursementCode(companyObj.code, paymentDate);
      const docNumber = await generateNextDocumentNumber(
        'payment_slip',
        companyObj.code,
        paymentDate
      );
      const slipPath = await uploadReceiptFile(
        slipFile,
        `reimbursements/${companyObj.code}`,
        `${voucherCode}_SLIP`
      );

      const expenseIdList = selectedExpenses.map((x) => x.id);
      const allocations: ReimbursementAllocation[] = selectedExpenses.map((exp) => {
        const allocated = Number((allocationMap[exp.id] || 0).toFixed(2));
        const prevReimb = Number(exp.reimbursed_amount || 0);
        const totalAfter = Number((prevReimb + allocated).toFixed(2));
        const billAmt = Number(exp.amount);
        const status: 'partial' | 'reimbursed' =
          totalAfter >= billAmt - 0.01 ? 'reimbursed' : 'partial';
        return {
          expense_id: exp.id,
          receipt_code: exp.receipt_code,
          allocated_amount: allocated,
          previous_reimbursed: prevReimb,
          bill_amount: billAmt,
          status,
        };
      });

      const resolvedPhone =
        profiles.find((p) => p.id === resolvedRecipientUserId)?.phone || '';

      const { data: createdRmb, error: rmbErr } = await supabase
        .from('reimbursements')
        .insert({
          voucher_code: voucherCode,
          doc_number: docNumber,
          company_id: targetCompanyId,
          recipient_user_id: resolvedRecipientUserId || null,
          recipient_name: finalRecipientName,
          recipient_role_label: recipientType,
          recipient_email: recipientEmail.trim(),
          recipient_phone: resolvedPhone,
          approved_by_user_id: user.id,
          approved_by_name: profile?.full_name || user.email || 'Admin',
          total_amount: Number(allocatedTotal.toFixed(2)),
          expense_count: selectedExpenses.length,
          expense_ids: expenseIdList,
          allocations,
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

      const byCompanyGreen: Record<string, string[]> = {};
      const byCompanyPartial: Record<string, string[]> = {};

      for (const exp of selectedExpenses) {
        const alloc = allocations.find((a) => a.expense_id === exp.id)!;
        const newReimb = Number((alloc.previous_reimbursed + alloc.allocated_amount).toFixed(2));
        const { error: updErr } = await supabase
          .from('expenses')
          .update({
            reimbursement_id: createdRmb.id,
            reimbursement_status: alloc.status,
            reimbursed_amount: newReimb,
            updated_at: new Date().toISOString(),
          })
          .eq('id', exp.id);

        if (updErr) {
          throw new Error(`Failed updating ${exp.receipt_code}: ${updErr.message}`);
        }

        if (alloc.status === 'reimbursed') {
          byCompanyGreen[exp.company_id] = byCompanyGreen[exp.company_id] || [];
          byCompanyGreen[exp.company_id].push(exp.receipt_code);
        } else {
          byCompanyPartial[exp.company_id] = byCompanyPartial[exp.company_id] || [];
          byCompanyPartial[exp.company_id].push(exp.receipt_code);
        }
      }

      let totalSheetMarked = 0;
      const allCompIds = Array.from(
        new Set([...Object.keys(byCompanyGreen), ...Object.keys(byCompanyPartial)])
      );
      for (const cid of allCompIds) {
        const sheetRes = await triggerMarkReimbursedSheetRows(
          cid,
          byCompanyGreen[cid] || [],
          byCompanyPartial[cid] || []
        );
        if (sheetRes.success && sheetRes.data?.highlighted_rows) {
          totalSheetMarked += Number(sheetRes.data.highlighted_rows);
        }
      }

      const notifyTargets = resolvedRecipientUserId ? [resolvedRecipientUserId] : uniqueSubmitters;
      if (notifyTargets.length > 0) {
        const approverDisplay = profile?.full_name || 'Admin';
        const notifRows = notifyTargets.map((uid) => ({
          recipient_user_id: uid,
          title: `Reimbursement Paid: ${formatINR(allocatedTotal)} (${voucherCode})`,
          message: `${approverDisplay} paid ${formatINR(allocatedTotal)} for ${
            selectedExpenses.length
          } approved expense${selectedExpenses.length > 1 ? 's' : ''} (${finalRecipientName}) via ${paymentMethod}${
            paymentRef.trim() ? ` (Ref: ${paymentRef.trim()})` : ''
          }. Official letterhead CA PDF is ready.`,
          type: 'reimbursement_approved',
          related_reimbursement_id: createdRmb.id,
        }));
        await supabase.from('notifications').insert(notifRows);
        notifyExpenseWhatsApp({
          recipientUserIds: notifyTargets,
          notifyRole: 'users',
          messageText: `Reimbursement Paid: ${formatINR(allocatedTotal)} (${voucherCode}) for ${
            selectedExpenses.length
          } expense${selectedExpenses.length > 1 ? 's' : ''} via ${paymentMethod}${
            paymentRef.trim() ? ` (Ref: ${paymentRef.trim()})` : ''
          }.\n\nView your payout slip:\nhttps://abcofncc.in/`,
        });
      }

      triggerReimbursementSlipArchive(createdRmb.id);

      const slipLocalUrl = slipPreviewUrl;
      const settledList = [...selectedExpenses];
      const settledRmb = createdRmb as Reimbursement;

      setLastSettled({
        reimbursement: settledRmb,
        expenses: settledList,
        slipLocalUrl,
        sheetMarked: totalSheetMarked,
      });

      generateReimbursementPdf({
        reimbursement: settledRmb,
        expenses: settledList,
        company: companyObj,
        slipLocalPreviewUrl: slipLocalUrl,
      }).catch((pdfErr) => console.warn('Auto PDF generation notice:', pdfErr));

      setAllocationMap({});
      setRoundOffResult(null);
      setActiveRoundOffMode(null);
      setPayoutAmountInput('');
      setPaymentRef('');
      setNotes('');
      setSlipFile(null);
      setSlipPreviewUrl('');
      onRefresh();
    } catch (err: any) {
      console.error('Reimbursement settlement error:', err);
      setErrorMsg(err.message || 'Failed to settle reimbursement.');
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

  const stageTotalAmount = peopleInStage.reduce((s, p) => s + p.total, 0);

  return (
    <div className="w-full min-w-0 space-y-5 pb-6">
      {/* Top Header with 2-Stage Workflow + History Tabs */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full fyn-blue-glow-dot shrink-0" />
            <span className="text-[11px] font-mono uppercase tracking-wider text-sky-400 font-semibold">
              2-Step Approval &amp; Batch Settlement
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1 flex items-center gap-2">
            <BadgeIndianRupee className="w-5 h-5 text-sky-400 shrink-0" />
            Reimbursements &amp; Company Payments
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Step 1: Approve bills (or Disapprove &amp; request proofs) • Step 2: Settle Approved bills together + Sheet GREEN + Letterhead PDF to CA &amp; Worker.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setSubTab('approve');
              setAllocationMap({});
              setPayoutAmountInput('');
            }}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              subTab === 'approve'
                ? 'fyn-pill-active text-amber-200'
                : 'bg-black border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>1. Approve ({unapprovedExpenses.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSubTab('settle');
              setAllocationMap({});
              setPayoutAmountInput('');
            }}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              subTab === 'settle'
                ? 'fyn-pill-active text-sky-200'
                : 'bg-black border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Send className="w-3.5 h-3.5 text-sky-400" />
            <span>2. Settle Approved ({approvedUnpaidExpenses.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('paid_history')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              subTab === 'paid_history'
                ? 'fyn-pill-active text-emerald-200'
                : 'bg-black border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5 text-emerald-400" />
            <span>3. Already Paid ({filteredReimbursements.length})</span>
          </button>

          {onOpenReimbursementHistory && (
            <button
              type="button"
              onClick={onOpenReimbursementHistory}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-black border border-sky-500/40 hover:border-sky-400 text-sky-300 transition-all flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Full History</span>
            </button>
          )}
        </div>
      </div>

      {/* Just-Settled Success Banner */}
      {lastSettled && (() => {
        const compObj = effectiveCompanies.find((c) => c.id === lastSettled.reimbursement.company_id);
        return (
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
                    Voucher{' '}
                    <span className="font-mono text-sky-400">
                      {lastSettled.reimbursement.voucher_code}
                    </span>{' '}
                    • Worker notified •{' '}
                    {lastSettled.sheetMarked
                      ? `${lastSettled.sheetMarked} row${lastSettled.sheetMarked > 1 ? 's' : ''} turned GREEN in Google Sheets`
                      : 'Google Sheet updated'}{' '}
                    • Official Letterhead CA PDF downloaded.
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
                <span>Download Letterhead CA PDF</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setSendModalState({
                    reimbursement: lastSettled.reimbursement,
                    linkedExpenses: lastSettled.expenses,
                    channel: 'outlook',
                    target: 'ca',
                  })
                }
                className="px-3.5 py-2 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Send to CA{compObj?.ca_name ? ` (${compObj.ca_name})` : ''}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setSendModalState({
                    reimbursement: lastSettled.reimbursement,
                    linkedExpenses: lastSettled.expenses,
                    channel: 'outlook',
                    target: 'worker',
                  })
                }
                className="px-3.5 py-2 rounded-xl bg-black border border-emerald-500/40 hover:border-emerald-400 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Email Worker ({lastSettled.reimbursement.recipient_name})</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setSendModalState({
                    reimbursement: lastSettled.reimbursement,
                    linkedExpenses: lastSettled.expenses,
                    channel: 'whatsapp',
                    target: 'worker',
                  })
                }
                className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        );
      })()}

      {subTab !== 'paid_history' ? (
        <>
          {/* People Filter Card + Stage Controls */}
          <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  {subTab === 'approve'
                    ? 'Stage 1: Expenses Waiting for Admin Approval'
                    : 'Stage 2: Approved & Unpaid Expenses Ready for Payment'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {subTab === 'approve' ? 'Pending review total:' : 'Approved unpaid total:'}{' '}
                  <span className="font-mono font-bold text-sky-300">
                    {formatINR(stageTotalAmount)}
                  </span>
                  {isLoadingDriveImages && (
                    <span className="ml-2 text-sky-400 animate-pulse">
                      • Loading Drive receipts...
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter company"
                  value={companyFilter}
                  onChange={(e) => {
                    setCompanyFilter(e.target.value);
                    setAllocationMap({});
                    setPayoutAmountInput('');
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
                      setAllocationMap({});
                      setPayoutAmountInput('');
                    }}
                    className="rounded border-slate-700 text-sky-500 focus:ring-sky-500"
                  />
                  <span>Include company-paid</span>
                </label>
              </div>
            </div>

            {subTab === 'settle' && unapprovedExpenses.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-amber-200">
                  <strong>{unapprovedExpenses.length}</strong> expense
                  {unapprovedExpenses.length > 1 ? 's' : ''} are still pending approval (not yet in Settle queue).
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('approve')}
                  className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold shrink-0"
                >
                  Go to 1. Approve Bills →
                </button>
              </div>
            )}

            <div className="flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => handleSelectPerson('all')}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all text-left shrink-0 ${
                  personFilter === 'all'
                    ? 'fyn-pill-active text-white'
                    : 'bg-black border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div>All People</div>
                <div className="text-[11px] font-mono text-sky-300 mt-0.5">
                  {formatINR(stageTotalAmount)} ({activeStageList.length})
                </div>
              </button>

              {peopleInStage.map((person) => (
                <button
                  key={person.userId}
                  type="button"
                  onClick={() => handleSelectPerson(person.userId)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all text-left shrink-0 ${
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
                    {formatINR(person.total)} • {person.count}{' '}
                    {person.count === 1 ? 'bill' : 'bills'}
                  </div>
                </button>
              ))}
            </div>

            {subTab === 'settle' && (
              <div className="pt-3 border-t border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="flex-1 min-w-0">
                    <label className="block text-[11px] font-semibold text-sky-300 mb-1">
                      Target Payout Amount — Auto-Select Oldest Approved Bills (FIFO)
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1 max-w-xs">
                        <span className="absolute left-3 top-2 text-slate-400 text-xs font-mono">₹</span>
                        <input
                          type="number"
                          step="0.01"
                          min="1"
                          placeholder="e.g. 5000"
                          value={payoutAmountInput}
                          onChange={(e) => {
                            setPayoutAmountInput(e.target.value);
                            if (roundOffResult) setRoundOffResult(null);
                          }}
                          className="w-full bg-black border border-slate-800 rounded-xl pl-7 pr-3 py-2 text-xs font-mono text-white placeholder-slate-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAutoAllocate}
                        disabled={visibleExpenses.length === 0}
                        className="fyn-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Auto-Select</span>
                      </button>
                    </div>
                  </div>

                  <div className="text-right text-[11px] text-slate-400 shrink-0">
                    <div>
                      Selected for Payout:{' '}
                      <span className="font-mono font-bold text-emerald-400">
                        {formatINR(allocatedTotal)}
                      </span>
                    </div>
                    <div>Across {selectedExpenses.length} oldest approved bill(s)</div>
                  </div>
                </div>

                {/* Nearest Whole-Bill Round-Off Suggestions */}
                {roundOffResult && (
                  <div className="p-3 rounded-xl bg-black/70 border border-sky-500/30 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-sky-300">
                        {roundOffResult.isExact
                          ? `Exact match found for ${formatINR(roundOffResult.target)} (oldest bills selected in full)!`
                          : `Nearest whole-bill options for ${formatINR(roundOffResult.target)} (oldest first):`}
                      </span>
                      {!roundOffResult.isExact && roundOffResult.lower && roundOffResult.higher && (
                        <button
                          type="button"
                          onClick={() => handleChooseRoundOff('split')}
                          className={`text-[11px] underline ${
                            activeRoundOffMode === 'split'
                              ? 'text-amber-300 font-semibold'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Or split last bill to pay exact {formatINR(roundOffResult.target)}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {roundOffResult.lower && (
                        <button
                          type="button"
                          onClick={() => handleChooseRoundOff('lower')}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            activeRoundOffMode === 'lower'
                              ? 'fyn-pill-active text-white'
                              : 'bg-slate-900/90 border-slate-800 hover:border-slate-600 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                              {roundOffResult.isExact ? 'Exact Match' : 'Option 1 · Under Target'}
                            </span>
                            {roundOffResult.recommended === 'lower' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
                                Nearest
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-mono font-bold text-white mt-0.5">
                            {formatINR(roundOffResult.lower.total)}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {roundOffResult.lower.count} oldest bill{roundOffResult.lower.count === 1 ? '' : 's'} paid in full
                            {!roundOffResult.isExact &&
                              ` • ${formatINR(Math.abs(roundOffResult.lower.diff))} below target`}
                          </div>
                        </button>
                      )}

                      {roundOffResult.higher && !roundOffResult.isExact && (
                        <button
                          type="button"
                          onClick={() => handleChooseRoundOff('higher')}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            activeRoundOffMode === 'higher'
                              ? 'fyn-pill-active text-white'
                              : 'bg-slate-900/90 border-slate-800 hover:border-slate-600 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-sky-300">
                              Option 2 · Add 1 More Bill
                            </span>
                            {roundOffResult.recommended === 'higher' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">
                                Nearest
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-mono font-bold text-white mt-0.5">
                            {formatINR(roundOffResult.higher.total)}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {roundOffResult.higher.count} oldest bills • +{formatINR(roundOffResult.higher.diff)} above target (adds {roundOffResult.higher.lastBillCode} • {formatINR(roundOffResult.higher.lastBillAmount)})
                          </div>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Expenses Queue Column */}
            <div
              className={`${
                subTab === 'settle' ? 'lg:col-span-7' : 'lg:col-span-12'
              } fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-4`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {subTab === 'approve'
                      ? `Unapproved Transactions (${visibleExpenses.length})`
                      : `Approved & Unpaid Transactions (${visibleExpenses.length})`}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {subTab === 'approve'
                      ? 'Verify uploaded receipts, click Approve to move into settlement queue, or Disapprove to request proof.'
                      : 'Select approved bills to settle together in one bank/UPI payout.'}
                  </p>
                </div>

                {subTab === 'approve' && visibleExpenses.length > 0 && (
                  <button
                    type="button"
                    onClick={handleBulkApprove}
                    disabled={
                      isBulkApproving ||
                      visibleExpenses.every((e) => e.review_status === 'disapproved')
                    }
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    {isBulkApproving ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCheck className="w-4 h-4" />
                    )}
                    <span>Approve All Pending</span>
                  </button>
                )}

                {subTab === 'settle' && visibleExpenses.length > 0 && (
                  <button
                    type="button"
                    onClick={selectAllVisibleForSettle}
                    className="px-3 py-1.5 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-sky-300 transition-colors"
                  >
                    {selectedExpenses.length === visibleExpenses.length
                      ? 'Clear Selection'
                      : 'Select All Approved'}
                  </button>
                )}
              </div>

              {visibleExpenses.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                  <p className="text-sm font-semibold text-white">
                    {subTab === 'approve'
                      ? 'No bills waiting for approval!'
                      : 'No approved unpaid bills to settle'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {subTab === 'settle' && unapprovedExpenses.length > 0
                      ? 'Switch to "1. Approve" first to review and approve pending bills.'
                      : 'All caught up for this selection.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleExpenses.map((exp) => {
                    const remainingDue = getRemainingDue(exp);
                    const alloc = allocationMap[exp.id] || 0;
                    const isChecked = alloc > 0;
                    const isPartialAlloc = isChecked && alloc < remainingDue - 0.01;
                    const attachments = getExpenseAttachments(exp);
                    const submitterName =
                      profiles.find((p) => p.id === exp.user_id)?.full_name ||
                      exp.user?.full_name ||
                      'Member';
                    const isDisapproved = exp.review_status === 'disapproved';
                    const isResubmitted = exp.review_status === 'resubmitted';

                    return (
                      <div
                        key={exp.id}
                        className={`rounded-xl border p-3.5 transition-all space-y-3 ${
                          isDisapproved
                            ? 'bg-rose-500/10 border-rose-500/40'
                            : isPartialAlloc
                            ? 'bg-amber-500/10 border-amber-400/50'
                            : isChecked
                            ? 'bg-emerald-500/10 border-emerald-400/50 shadow-[0_0_16px_rgba(16,185,129,0.12)]'
                            : 'bg-black/80 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {subTab === 'settle' && (
                            <button
                              type="button"
                              onClick={() => toggleExpense(exp)}
                              aria-label={`Select ${exp.receipt_code}`}
                              className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                isChecked
                                  ? 'bg-sky-500 border-sky-400 text-black'
                                  : 'bg-slate-900 border-slate-700 hover:border-sky-400'
                              }`}
                            >
                              {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </button>
                          )}

                          <div
                            onClick={() => subTab === 'settle' && toggleExpense(exp)}
                            className={`flex-1 min-w-0 space-y-1 ${
                              subTab === 'settle' ? 'cursor-pointer' : ''
                            }`}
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
                                  {exp.reimbursement_status === 'partial' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                                      {formatINR(exp.reimbursed_amount || 0)} paid earlier
                                    </span>
                                  )}
                                  {isDisapproved && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold">
                                      Disapproved • Waiting Proof
                                    </span>
                                  )}
                                  {isResubmitted && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold">
                                      Worker Replied • Verify
                                    </span>
                                  )}
                                  {exp.review_status === 'approved' && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                                      Approved • Ready to Settle
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {formatDate(exp.expense_date)} • {formatTime12(exp.expense_time)} •{' '}
                                  {exp.payment_type} • {exp.paid_from}
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <div className="font-mono text-sm sm:text-base font-bold text-emerald-400">
                                  {formatINR(remainingDue)}
                                </div>
                                {isChecked && (
                                  <div
                                    className={`text-[10px] font-bold font-mono mt-0.5 ${
                                      isPartialAlloc ? 'text-amber-300' : 'text-emerald-300'
                                    }`}
                                  >
                                    {isPartialAlloc
                                      ? `Allocating ${formatINR(alloc)}`
                                      : 'Full -> Sheet GREEN'}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="text-xs text-white font-medium break-words">
                              {exp.description}
                            </div>

                            {exp.review_note && (
                              <div className="text-[11px] text-amber-300 bg-amber-500/10 rounded-lg px-2 py-1 border border-amber-500/20">
                                Query: {exp.review_note}
                                {exp.worker_reply && (
                                  <span className="block text-sky-300 mt-0.5">
                                    Worker Reply: {exp.worker_reply}
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                                <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                                  {exp.category}
                                  {exp.sub_category ? ` / ${exp.sub_category}` : ''}
                                </span>
                                {exp.merchant_or_payee && (
                                  <span>Payee: {exp.merchant_or_payee}</span>
                                )}
                                {exp.payment_id && (
                                  <span className="font-mono text-slate-400">
                                    Ref: {exp.payment_id}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                {subTab === 'approve' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleQuickApproveExpense(exp);
                                    }}
                                    disabled={approvingId === exp.id}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>{approvingId === exp.id ? 'Approving...' : 'Approve'}</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setChattingExpense(exp);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-black border border-slate-800 hover:border-sky-400 text-sky-300 text-[10px] font-semibold inline-flex items-center gap-1"
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  <span>Chat</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setClarifyingExpense(exp);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-black border border-slate-800 hover:border-amber-400 text-amber-300 text-[10px] font-semibold inline-flex items-center gap-1"
                                >
                                  <MessageSquareWarning className="w-3 h-3" />
                                  <span>
                                    {isDisapproved
                                      ? 'Update Query / Approve'
                                      : isResubmitted
                                      ? 'Inspect Reply'
                                      : 'Disapprove / Query'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* ALL Uploaded Screenshots Visible Inline in Scrollable Filmstrip */}
                        {attachments.length > 0 ? (
                          <div
                            className={`${
                              subTab === 'settle' ? 'pl-8' : ''
                            } pt-2 border-t border-slate-800/80 space-y-1.5`}
                          >
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                              <Images className="w-3.5 h-3.5" />
                              <span>
                                {attachments.length}{' '}
                                {attachments.length === 1
                                  ? 'Uploaded Receipt'
                                  : 'Uploaded Receipts (Scroll & tap to inspect)'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 overflow-x-auto pb-1.5">
                              {attachments.map((att, idx) => {
                                const thumbUrl = resolveAttachmentImageSrc(
                                  att,
                                  driveCache,
                                  failedImageUrls
                                );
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
                                        onError={() =>
                                          setFailedImageUrls((prev) => ({
                                            ...prev,
                                            [thumbUrl]: true,
                                          }))
                                        }
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                    ) : (
                                      <div className="w-full h-full flex flex-col items-center justify-center p-1 text-[9px] text-sky-300">
                                        {isLoadingDriveImages ? (
                                          <RefreshCw className="w-3.5 h-3.5 animate-spin mb-0.5" />
                                        ) : (
                                          <ExternalLink className="w-3.5 h-3.5 mb-0.5" />
                                        )}
                                        <span>{isLoadingDriveImages ? 'Loading' : 'Drive'}</span>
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
                          <div className="text-[10px] text-slate-500">
                            No receipt image attached (Cash / manual entry)
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Payout Settlement Box (only in Stage 2: Settle Approved) */}
            {subTab === 'settle' && (
              <form
                onSubmit={handleSettleApprovedTransactions}
                className="lg:col-span-5 fyn-blue-panel rounded-2xl p-4 sm:p-5 space-y-4 lg:sticky lg:top-20"
              >
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-sky-400" />
                      Settle Approved Payout
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Paying {selectedExpenses.length} approved bill
                      {selectedExpenses.length === 1 ? '' : 's'} together.
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Total</div>
                    <div className="font-mono text-lg font-extrabold text-sky-400">
                      {formatINR(allocatedTotal)}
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
                      Link Team Profile (Notify)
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
                          Ready for settlement, Drive &amp; Letterhead PDF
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
                      <span>Settling, Turning Sheet Green &amp; Generating PDF...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        Settle &amp; Pay ({formatINR(allocatedTotal)}) + Notify + CA PDF
                      </span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </>
      ) : (
        /* Stage 3: Already Paid by Company History */
        <div className="space-y-5">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Settled Reimbursement Vouchers ({filteredReimbursements.length})
            </h3>
            {filteredReimbursements.length === 0 ? (
              <div className="fyn-glass-card rounded-2xl p-8 text-center text-slate-400 text-xs">
                No reimbursement vouchers settled yet.
              </div>
            ) : (
              filteredReimbursements.map((rmb) => {
                const rmbIdSet = new Set(rmb.expense_ids || []);
                const linkedExpenses = expenses.filter(
                  (e) => e.reimbursement_id === rmb.id || rmbIdSet.has(e.id)
                );
                const comp = effectiveCompanies.find((c) => c.id === rmb.company_id);
                const isRevoked = rmb.status === 'cancelled';

                return (
                  <div
                    key={rmb.id}
                    className={`fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3 ${
                      isRevoked ? 'border-rose-500/40 opacity-85' : ''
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
                              REVOKED • REVERSED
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
                        </div>
                        <div className="text-sm font-bold text-white">
                          {isRevoked ? 'Revoked Payout ' : 'Paid '}
                          {formatINR(rmb.total_amount)} to {rmb.recipient_name}{' '}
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
                        {isRevoked && (
                          <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5 mt-1">
                            <strong>Revoked</strong>
                            {rmb.revoked_by_name ? ` by ${rmb.revoked_by_name}` : ''}
                            {rmb.revoked_at ? ` on ${formatDate(rmb.revoked_at.slice(0, 10))}` : ''}
                            {rmb.revoke_reason ? ` — Reason: ${rmb.revoke_reason}` : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-800/80 w-full">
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
                          <span>CA Letterhead PDF</span>
                        </button>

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
                          <span>Send to CA</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setSendModalState({
                              reimbursement: rmb,
                              linkedExpenses,
                              channel: 'outlook',
                              target: 'worker',
                            })
                          }
                          className="px-3 py-2 rounded-xl bg-black border border-emerald-500/40 hover:border-emerald-400 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send to Worker</span>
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

          <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center justify-between gap-2">
              <span>All Expenses Already Paid by Company ({alreadyPaidCompanyExpenses.length})</span>
              <span className="font-mono text-emerald-400">
                {formatINR(alreadyPaidCompanyExpenses.reduce((s, e) => s + Number(e.amount), 0))}
              </span>
            </h3>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {alreadyPaidCompanyExpenses.map((exp) => (
                <div
                  key={exp.id}
                  className="p-3 rounded-xl bg-black/80 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-sky-400">{exp.receipt_code}</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                        {exp.reimbursement_status === 'reimbursed' ? 'Reimbursed' : exp.paid_from}
                      </span>
                    </div>
                    <div className="text-white truncate mt-0.5">{exp.description}</div>
                    <div className="text-[10px] text-slate-400">
                      {formatDate(exp.expense_date)} • {exp.merchant_or_payee}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-emerald-400 shrink-0">
                    {formatINR(exp.amount)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Multi-Screenshot Gallery Modal with Zoom, Pan, Rotate & Drive Embed Fallback */}
      <ReceiptPreviewModal
        gallery={galleryState}
        onClose={() => setGalleryState(null)}
      />

      {/* Disapprove / Worker Proof Clarification Modal */}
      <ExpenseClarificationModal
        expense={clarifyingExpense}
        onClose={() => setClarifyingExpense(null)}
        onUpdated={onRefresh}
      />

      {/* In-App Unified Chat & Proofs Modal */}
      <ExpenseChatModal
        expense={chattingExpense}
        onClose={() => setChattingExpense(null)}
        onUpdated={onRefresh}
      />

      {/* Outlook Email & WhatsApp PDF Attachment Sender */}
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
              ? profiles.find((p) => p.id === sendModalState.reimbursement.recipient_user_id)
                  ?.phone || ''
              : ''
          }
          onClose={() => setSendModalState(null)}
          onOpenIntegrationsSetup={onOpenIntegrationsSetup}
        />
      )}

      {/* Revoke / Reversal Modal */}
      <RevokeVoucherModal
        reimbursement={revokingState?.reimbursement || null}
        linkedExpenses={revokingState?.linkedExpenses || []}
        onClose={() => setRevokingState(null)}
        onRevoked={() => {
          setLastSettled(null);
          onRefresh();
        }}
      />

      {/* Admin Edit Transaction Reference Modal */}
      <EditVoucherRefModal
        reimbursement={editingRefVoucher}
        onClose={() => setEditingRefVoucher(null)}
        onSaved={onRefresh}
      />
    </div>
  );
};
