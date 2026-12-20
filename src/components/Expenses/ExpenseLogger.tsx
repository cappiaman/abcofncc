// ==============================================================================
// EXPENSE LOGGER COMPONENT
// Dual Mode: AI Vision Screenshot Scan (Single & Multi-Screenshot Same-Order)
// & Manual/Cash Quick Entry
// ==============================================================================

import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  Company,
  Project,
  ExpenseCategoryConfig,
  DEFAULT_EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  PAID_FROM_SOURCES,
  CategoryType,
  PaymentMethod,
  PaidFromSource,
  AIParseResult,
  DetectedImageAmount,
  ReceiptAttachment,
  DEFAULT_COMPANIES,
} from '../../types';
import {
  uploadReceiptFile,
  getNextReceiptCode,
  triggerExpenseSync,
  parseReceiptWithAI,
  supabase,
} from '../../lib/supabase';
import { getTodayDateStr, getCurrentTimeStr, formatINR } from '../../lib/utils';
import { generateNextDocumentNumber } from '../../lib/docNumbers';
import { compressReceiptImage } from '../../lib/imageCompression';
import { ProjectMultiSelect } from '../Projects/ProjectMultiSelect';
import {
  Sparkles,
  Camera,
  Upload,
  Coins,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Clock,
  Building2,
  FileText,
  IndianRupee,
  RefreshCw,
  X,
  CreditCard,
  Tag,
  ExternalLink,
  Images,
  Plus,
  Layers,
} from 'lucide-react';

interface SelectedPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

interface ExpenseLoggerProps {
  companies: Company[];
  projects?: Project[];
  categories?: ExpenseCategoryConfig[];
  onExpenseCreated: (keepLogging?: boolean) => void;
  defaultCompanyId?: string;
}

export const ExpenseLogger: React.FC<ExpenseLoggerProps> = ({
  companies,
  projects = [],
  categories = DEFAULT_EXPENSE_CATEGORIES,
  onExpenseCreated,
  defaultCompanyId,
}) => {
  const { user } = useAuth();

  // Mode: 'ai' (Screenshot scan) or 'manual' (Cash / Petty Cash / Historical)
  const [mode, setMode] = useState<'ai' | 'manual'>('ai');

  // Multi-photo upload & same-order decision state
  const [selectedPhotos, setSelectedPhotos] = useState<SelectedPhoto[]>([]);
  const [queuedPhotos, setQueuedPhotos] = useState<SelectedPhoto[]>([]);
  const [queueTotalCount, setQueueTotalCount] = useState<number>(0);
  const [multiPhotoDecision, setMultiPhotoDecision] = useState<
    'pending' | 'same_order' | 'separate' | null
  >(null);

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lowConfidenceFields, setLowConfidenceFields] = useState<string[]>([]);
  const [detectedRemarkNote, setDetectedRemarkNote] = useState<string | null>(null);
  const [detectedAmounts, setDetectedAmounts] = useState<DetectedImageAmount[]>([]);
  const [amountSelectionReason, setAmountSelectionReason] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const effectiveCompanies = companies && companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const activeCategories = (
    categories && categories.length > 0 ? categories : DEFAULT_EXPENSE_CATEGORIES
  ).filter((c) => c.is_active);
  const effectiveCategories =
    activeCategories.length > 0 ? activeCategories : DEFAULT_EXPENSE_CATEGORIES;

  // Form Fields
  const [companyId, setCompanyId] = useState<string>(
    defaultCompanyId || effectiveCompanies[0].id
  );
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [amount, setAmount] = useState<string>('');
  const [expenseDate, setExpenseDate] = useState<string>(getTodayDateStr());
  const [expenseTime, setExpenseTime] = useState<string>(getCurrentTimeStr());
  const [category, setCategory] = useState<CategoryType>(
    effectiveCategories[1]?.name || effectiveCategories[0]?.name || 'Food & Tea'
  );
  const [subCategory, setSubCategory] = useState<string>(
    effectiveCategories[1]?.sub_categories?.[0] || ''
  );
  const [paymentType, setPaymentType] = useState<PaymentMethod>('Paytm / UPI');
  const [paidFrom, setPaidFrom] = useState<PaidFromSource>('Personal Account');
  const [merchantOrPayee, setMerchantOrPayee] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [paymentId, setPaymentId] = useState<string>('');

  // Update default company when available
  useEffect(() => {
    if (!companyId || !effectiveCompanies.some((c) => c.id === companyId)) {
      setCompanyId(defaultCompanyId || effectiveCompanies[0].id);
    }
  }, [effectiveCompanies, defaultCompanyId, companyId]);

  // Handle file selection (supports 1 or multiple screenshots; appends when adding more)
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const newPhotos: SelectedPhoto[] = Array.from(fileList).map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));

    // Reset input value so picking the same file again still fires onChange
    e.target.value = '';

    setErrorMessage(null);
    setSuccessMessage(null);

    const combined = [...selectedPhotos, ...newPhotos];
    setSelectedPhotos(combined);

    if (combined.length === 1) {
      setMultiPhotoDecision(null);
      if (mode === 'ai') {
        handleAIAnalyze(combined.map((p) => p.file));
      }
    } else if (combined.length >= 2) {
      if (multiPhotoDecision === 'same_order') {
        // User already confirmed same order and added another screenshot (e.g. 3rd SS)
        if (mode === 'ai') {
          handleAIAnalyze(combined.map((p) => p.file));
        }
      } else {
        // Ask user explicitly: "Are they for the same order?"
        setMultiPhotoDecision('pending');
        setDetectedAmounts([]);
        setAmountSelectionReason(null);
      }
    }
  };

  // User confirms: Yes, all uploaded photos are for the SAME order
  const handleConfirmSameOrder = () => {
    setMultiPhotoDecision('same_order');
    if (mode === 'ai' && selectedPhotos.length > 0) {
      handleAIAnalyze(selectedPhotos.map((p) => p.file));
    }
  };

  // User says: No, these are DIFFERENT orders -> log them one by one
  const handleConfirmSeparateOrders = () => {
    if (selectedPhotos.length <= 1) return;
    const [firstPhoto, ...restPhotos] = selectedPhotos;
    setQueueTotalCount(selectedPhotos.length);
    setSelectedPhotos([firstPhoto]);
    setQueuedPhotos(restPhotos);
    setMultiPhotoDecision('separate');
    setDetectedAmounts([]);
    setAmountSelectionReason(null);

    if (mode === 'ai') {
      handleAIAnalyze([firstPhoto.file]);
    }
  };

  // Remove a single photo from the current list
  const handleRemovePhoto = (photoId: string) => {
    const target = selectedPhotos.find((p) => p.id === photoId);
    if (target) {
      URL.revokeObjectURL(target.previewUrl);
    }

    const remaining = selectedPhotos.filter((p) => p.id !== photoId);
    setSelectedPhotos(remaining);

    if (remaining.length === 0) {
      setMultiPhotoDecision(null);
      setDetectedAmounts([]);
      setAmountSelectionReason(null);
      setDetectedRemarkNote(null);
    } else if (remaining.length === 1) {
      setMultiPhotoDecision(null);
      setDetectedAmounts([]);
      setAmountSelectionReason(null);
      if (mode === 'ai') {
        handleAIAnalyze([remaining[0].file]);
      }
    } else if (multiPhotoDecision === 'same_order' && mode === 'ai') {
      handleAIAnalyze(remaining.map((p) => p.file));
    }
  };

  // Run AI Vision Parsing (supports 1 or multiple screenshots together)
  const handleAIAnalyze = async (filesToAnalyze?: File[]) => {
    const rawFiles = filesToAnalyze || selectedPhotos.map((p) => p.file);
    if (rawFiles.length === 0) {
      setErrorMessage('Please select or capture a receipt screenshot first.');
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setLowConfidenceFields([]);
    setDetectedRemarkNote(null);
    setDetectedAmounts([]);
    setAmountSelectionReason(null);

    try {
      // Preserve full original files for Google Drive archival, but safely downscale
      // oversized camera photos (>1.5 MB) ONLY for the AI OCR request payload.
      const aiPayloadFiles = await Promise.all(
        rawFiles.map((file) =>
          file.size > 1_500_000 ? compressReceiptImage(file, 1600, 0.85) : Promise.resolve(file)
        )
      );

      const result: AIParseResult = await parseReceiptWithAI(aiPayloadFiles);

      if (result.amount !== null && result.amount !== undefined) {
        setAmount(result.amount.toString());
      }
      if (result.expense_date) {
        setExpenseDate(result.expense_date);
      }
      if (result.expense_time) {
        setExpenseTime(result.expense_time);
      }
      if (result.merchant_or_payee) {
        setMerchantOrPayee(result.merchant_or_payee);
      }
      if (result.description) {
        setDescription(result.description);
        setDetectedRemarkNote(result.description);
      }
      if (result.payment_id) {
        setPaymentId(result.payment_id);
      }
      if (result.payment_type && PAYMENT_METHODS.includes(result.payment_type as PaymentMethod)) {
        setPaymentType(result.payment_type as PaymentMethod);
      }
      if (result.suggested_category) {
        const matchedCat = effectiveCategories.find(
          (c) => c.name.toLowerCase() === result.suggested_category.toLowerCase()
        );
        if (matchedCat) {
          setCategory(matchedCat.name);
          if (result.suggested_sub_category) {
            setSubCategory(result.suggested_sub_category);
          } else if (matchedCat.sub_categories.length > 0) {
            setSubCategory(matchedCat.sub_categories[0]);
          } else {
            setSubCategory('');
          }
        }
      } else if (result.suggested_sub_category) {
        setSubCategory(result.suggested_sub_category);
      }
      if (result.low_confidence_fields && Array.isArray(result.low_confidence_fields)) {
        setLowConfidenceFields(result.low_confidence_fields);
      }
      if (result.detected_amounts && Array.isArray(result.detected_amounts)) {
        setDetectedAmounts(result.detected_amounts);
      }
      if (result.amount_selection_reason) {
        setAmountSelectionReason(result.amount_selection_reason);
      }
    } catch (err: any) {
      console.error('AI Analysis failed:', err);
      setErrorMessage(
        `AI Auto-parse Notice: ${err.message || 'Could not auto-extract fields. Please fill in manually.'}`
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Quick Preset buttons for Cash / Petty Cash mode
  const applyCashPreset = (
    cat: CategoryType,
    payFrom: PaidFromSource,
    defaultDesc: string,
    defaultSubCat = ''
  ) => {
    setCategory(cat);
    const matched = effectiveCategories.find((c) => c.name === cat);
    setSubCategory(defaultSubCat || matched?.sub_categories?.[0] || '');
    setPaymentType('Cash');
    setPaidFrom(payFrom);
    setDescription(defaultDesc);
    setMerchantOrPayee(defaultDesc);
  };

  // Reset form (optionally keeping queued separate photos or clearing all)
  const handleReset = (clearQueue = true) => {
    selectedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setSelectedPhotos([]);

    if (clearQueue) {
      queuedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setQueuedPhotos([]);
      setQueueTotalCount(0);
    }

    setMultiPhotoDecision(null);
    setAmount('');
    setExpenseDate(getTodayDateStr());
    setExpenseTime(getCurrentTimeStr());
    const defaultCat = effectiveCategories[1] || effectiveCategories[0];
    setCategory(defaultCat?.name || 'Food & Tea');
    setSubCategory(defaultCat?.sub_categories?.[0] || '');
    setPaymentType(mode === 'ai' ? 'Paytm / UPI' : 'Cash');
    setPaidFrom(mode === 'ai' ? 'Personal Account' : 'Personal Cash');
    setMerchantOrPayee('');
    setDescription('');
    setPaymentId('');
    setProjectIds([]);
    setLowConfidenceFields([]);
    setDetectedRemarkNote(null);
    setDetectedAmounts([]);
    setAmountSelectionReason(null);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  // Advance to next photo in queue when logging separate orders one by one
  const advanceQueueToNextPhoto = (
    nextPhoto: SelectedPhoto,
    remainingQueue: SelectedPhoto[],
    savedReceiptCode: string
  ) => {
    selectedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setSelectedPhotos([nextPhoto]);
    setQueuedPhotos(remainingQueue);
    setMultiPhotoDecision(remainingQueue.length > 0 ? 'separate' : null);

    setAmount('');
    setExpenseDate(getTodayDateStr());
    setExpenseTime(getCurrentTimeStr());
    const defaultCat = effectiveCategories[1] || effectiveCategories[0];
    setCategory(defaultCat?.name || 'Food & Tea');
    setSubCategory(defaultCat?.sub_categories?.[0] || '');
    setPaymentType(mode === 'ai' ? 'Paytm / UPI' : 'Cash');
    setPaidFrom(mode === 'ai' ? 'Personal Account' : 'Personal Cash');
    setMerchantOrPayee('');
    setDescription('');
    setPaymentId('');
    setLowConfidenceFields([]);
    setDetectedRemarkNote(null);
    setDetectedAmounts([]);
    setAmountSelectionReason(null);
    setErrorMessage(null);
    setSuccessMessage(
      `Saved ${savedReceiptCode}! Now reviewing next screenshot (${queueTotalCount - remainingQueue.length} of ${queueTotalCount}).`
    );

    if (mode === 'ai') {
      handleAIAnalyze([nextPhoto.file]);
    }
  };

  // Form Submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!user) {
      setErrorMessage('You must be signed in to log expenses.');
      return;
    }

    if (multiPhotoDecision === 'pending' && selectedPhotos.length > 1) {
      setErrorMessage(
        'Please confirm above whether the uploaded screenshots are for the Same Order or Separate Orders.'
      );
      return;
    }

    if (!companyId) {
      setErrorMessage('Please select a company for this expense.');
      return;
    }

    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMessage('Please enter a valid expense amount greater than 0.');
      return;
    }

    if (!description.trim()) {
      setErrorMessage('Please provide a short description or reason for this expense.');
      return;
    }

    const selectedCompany = effectiveCompanies.find((c) => c.id === companyId) || effectiveCompanies[0];
    if (!selectedCompany) {
      setErrorMessage('Selected company does not exist.');
      return;
    }

    // Resolve matching company to guarantee valid database UUID
    const dbCompany =
      (companies || []).find((c) => c.id === companyId || c.code === selectedCompany.code) ||
      selectedCompany;
    const finalCompanyId = dbCompany.id;

    setIsSubmitting(true);

    try {
      // 0. Guard against duplicate entries by Payment ID / UTR or identical (company, date, minute, amount)
      const trimmedPaymentId = paymentId.trim();
      const normalizedTime = (expenseTime || '12:00').slice(0, 5);
      let duplicateMatch: {
        receipt_code: string;
        amount: number;
        merchant_or_payee: string;
        reason: string;
      } | null = null;

      if (
        trimmedPaymentId &&
        trimmedPaymentId.toLowerCase() !== 'n/a' &&
        trimmedPaymentId.toLowerCase() !== 'none'
      ) {
        const { data: pidMatches } = await supabase
          .from('expenses')
          .select('receipt_code, amount, merchant_or_payee')
          .eq('payment_id', trimmedPaymentId)
          .limit(1);

        if (pidMatches && pidMatches.length > 0) {
          duplicateMatch = {
            receipt_code: pidMatches[0].receipt_code,
            amount: pidMatches[0].amount,
            merchant_or_payee: pidMatches[0].merchant_or_payee,
            reason: `matching Payment ID / UTR (${trimmedPaymentId})`,
          };
        }
      }

      if (!duplicateMatch) {
        const { data: slotMatches } = await supabase
          .from('expenses')
          .select('receipt_code, expense_time, amount, merchant_or_payee')
          .eq('company_id', finalCompanyId)
          .eq('expense_date', expenseDate)
          .eq('amount', numAmount)
          .limit(10);

        const sameMinuteMatch = (slotMatches || []).find(
          (row) => (row.expense_time || '').slice(0, 5) === normalizedTime
        );
        if (sameMinuteMatch) {
          duplicateMatch = {
            receipt_code: sameMinuteMatch.receipt_code,
            amount: sameMinuteMatch.amount,
            merchant_or_payee: sameMinuteMatch.merchant_or_payee,
            reason: `same company, date (${expenseDate}), time (${normalizedTime}), and amount (₹${numAmount})`,
          };
        }
      }

      if (duplicateMatch) {
        const allowAnyway = window.confirm(
          `Possible duplicate expense detected (${duplicateMatch.reason}).\n\nExisting entry: ${duplicateMatch.receipt_code} — ${duplicateMatch.merchant_or_payee} (₹${duplicateMatch.amount}).\n\nClick Cancel to stop (recommended), or OK to log it anyway.`
        );
        if (!allowAnyway) {
          setErrorMessage(
            `Duplicate blocked: matches existing ${duplicateMatch.receipt_code} (${duplicateMatch.reason}).`
          );
          setIsSubmitting(false);
          return;
        }
      }

      // 1. Generate unique receipt code AND sequential year-prefixed doc number
      const receiptCode = await getNextReceiptCode(selectedCompany.code, expenseDate);
      const docNumber = await generateNextDocumentNumber(
        'expense_slip',
        selectedCompany.code,
        expenseDate
      );

      // 2. Upload ALL attached screenshots to temporary Supabase Storage (full uncompressed resolution)
      const attachments: ReceiptAttachment[] = [];
      for (let i = 0; i < selectedPhotos.length; i++) {
        const photo = selectedPhotos[i];
        const suffixCode =
          selectedPhotos.length > 1 ? `${receiptCode}_${i + 1}` : receiptCode;
        const path = await uploadReceiptFile(photo.file, selectedCompany.code, suffixCode);
        const ext = photo.file.name.split('.').pop() || 'jpg';
        attachments.push({
          path,
          name: `${suffixCode}.${ext}`,
        });
      }

      const primaryPath = attachments[0]?.path || null;

      // 3. Insert expense row into Supabase
      const expenseTimestamp = `${expenseDate}T${expenseTime || '12:00'}:00Z`;

      const { data: newExpense, error: insertError } = await supabase
        .from('expenses')
        .insert({
          receipt_code: receiptCode,
          doc_number: docNumber,
          company_id: finalCompanyId,
          user_id: user.id,
          project_id: projectIds[0] || null,
          project_ids: projectIds,
          expense_date: expenseDate,
          expense_time: expenseTime || '12:00:00',
          expense_timestamp: expenseTimestamp,
          category,
          sub_category: subCategory.trim(),
          payment_type: paymentType,
          paid_from: paidFrom,
          merchant_or_payee: merchantOrPayee.trim() || description.trim(),
          description: description.trim(),
          payment_id: paymentId.trim(),
          amount: numAmount,
          receipt_image_path: primaryPath,
          receipt_attachments: attachments,
          sync_status: 'pending',
        })
        .select()
        .single();

      if (insertError || !newExpense) {
        throw new Error(insertError?.message || 'Failed to save expense record.');
      }

      // 4. Trigger Google Sheets & Drive live sync Edge Function (uploads ALL screenshots to Drive)
      triggerExpenseSync(newExpense.id);

      // If more separate expenses are queued, advance to next screenshot cleanly
      if (queuedPhotos.length > 0) {
        const [nextPhoto, ...remainingQueue] = queuedPhotos;
        onExpenseCreated(true);
        advanceQueueToNextPhoto(nextPhoto, remainingQueue, receiptCode);
        return;
      }

      const uploadedCountMsg =
        attachments.length > 1
          ? `All ${attachments.length} screenshots are syncing to Google Drive.`
          : 'Live sync to Google Sheets & Drive initiated.';

      setSuccessMessage(
        `Expense logged! Receipt: ${receiptCode} (Doc #: ${docNumber}). ${uploadedCountMsg}`
      );

      // Notify parent & reset form after a brief delay
      onExpenseCreated(false);
      setTimeout(() => {
        handleReset(true);
      }, 1500);
    } catch (err: any) {
      console.error('Error logging expense:', err);
      setErrorMessage(err.message || 'An error occurred while saving the expense.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFieldLowConfidence = (field: string) => lowConfidenceFields.includes(field);

  const numericDetected = detectedAmounts.filter(
    (d): d is DetectedImageAmount & { amount: number } =>
      typeof d.amount === 'number' && !isNaN(d.amount) && d.amount > 0
  );
  const sumOfDetected = numericDetected.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className="w-full max-w-2xl mx-auto space-y-5 sm:space-y-6 pb-6">
      {/* Mode Switcher */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-1.5 grid grid-cols-2 gap-1 shadow-lg">
        <button
          type="button"
          onClick={() => {
            setMode('ai');
            setPaymentType('Paytm / UPI');
            setPaidFrom('Personal Account');
          }}
          className={`min-w-0 py-2.5 px-2 sm:px-4 rounded-xl text-[11px] sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            mode === 'ai'
              ? 'bg-sky-600 text-white shadow-md shadow-sky-600/30'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-300 shrink-0" />
          <span className="truncate">AI Screenshot Scan</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('manual');
            setPaymentType('Cash');
            setPaidFrom('Personal Cash');
          }}
          className={`min-w-0 py-2.5 px-2 sm:px-4 rounded-xl text-[11px] sm:text-sm font-semibold transition-all flex items-center justify-center gap-1.5 sm:gap-2 ${
            mode === 'manual'
              ? 'bg-sky-600 text-white shadow-md shadow-sky-600/30'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Coins className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
          <span className="truncate">Cash / Manual</span>
        </button>
      </div>

      {/* Queue Progress Banner (when logging separate orders one by one) */}
      {queueTotalCount > 1 && (
        <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-400 shrink-0" />
            <span>
              <strong>Separate Orders Mode:</strong> Logging receipt{' '}
              <strong>{queueTotalCount - queuedPhotos.length}</strong> of{' '}
              <strong>{queueTotalCount}</strong> ({queuedPhotos.length} remaining in queue)
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleReset(true)}
            className="text-[11px] text-rose-300 hover:text-rose-200 underline shrink-0"
          >
            Cancel Queue
          </button>
        </div>
      )}

      {/* Notifications */}
      {successMessage && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-sm flex items-start gap-3 shadow-md">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-400" />
          <div className="space-y-1">
            <p className="font-semibold text-white">Expense Logged</p>
            <p className="text-xs text-emerald-300/90 leading-relaxed">{successMessage}</p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-sm flex items-start gap-3 shadow-md">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
          <div className="space-y-1">
            <p className="font-semibold text-white">Action Required</p>
            <p className="text-xs text-rose-300/90 leading-relaxed">{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Quick Presets for Cash Mode */}
      {mode === 'manual' && (
        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4">
          <label className="block text-xs font-semibold text-slate-300 mb-2.5">
            ⚡ Quick Cash Presets
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => applyCashPreset('Metro', 'Personal Cash', 'Metro Card Recharge / Token')}
              className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/50 text-left text-xs transition-all hover:bg-slate-800/50"
            >
              <div className="font-medium text-white">🚇 Metro</div>
              <div className="text-[10px] text-slate-400">Card / Token</div>
            </button>
            <button
              type="button"
              onClick={() => applyCashPreset('Rickshaw / Auto / Cab', 'Personal Cash', 'Auto Rickshaw / Cab Fare')}
              className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/50 text-left text-xs transition-all hover:bg-slate-800/50"
            >
              <div className="font-medium text-white">🛺 Auto / Rickshaw</div>
              <div className="text-[10px] text-slate-400">Daily Travel</div>
            </button>
            <button
              type="button"
              onClick={() => applyCashPreset('Food & Tea', 'Personal Cash', 'Chai & Snacks')}
              className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/50 text-left text-xs transition-all hover:bg-slate-800/50"
            >
              <div className="font-medium text-white">☕ Food & Tea</div>
              <div className="text-[10px] text-slate-400">Street / Refreshment</div>
            </button>
            <button
              type="button"
              onClick={() => applyCashPreset('Petty Cash', 'Company Petty Cash', 'Office Petty Expense')}
              className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/50 text-left text-xs transition-all hover:bg-slate-800/50"
            >
              <div className="font-medium text-white">💼 Petty Cash</div>
              <div className="text-[10px] text-slate-400">Company Cash</div>
            </button>
          </div>
        </div>
      )}

      {/* Main Upload / Review Form */}
      <form
        onSubmit={handleSubmit}
        toolname="log_company_expense"
        tooldescription="Submit an expense record with INR amount, category, payment method, and receipt screenshots to Supabase, Google Drive, and Google Sheets."
        className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 sm:p-6 shadow-xl space-y-5 sm:space-y-6 overflow-hidden"
      >
        {/* Hidden File Inputs (Gallery supports multiple selection!) */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Upload Box (Supports 1 or Multiple Screenshots) */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-sky-400" />
              <span>
                {mode === 'ai'
                  ? 'Payment & Order Screenshots (Select 1 or 2+ together)'
                  : 'Receipt Photo(s) (Optional)'}
              </span>
            </label>
            {selectedPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => handleReset(true)}
                className="text-[11px] text-rose-400 hover:underline flex items-center gap-1"
              >
                <X className="w-3 h-3" /> Clear All
              </button>
            )}
          </div>

          {selectedPhotos.length === 0 ? (
            <div className="border-2 border-dashed border-slate-800 hover:border-sky-500/50 rounded-2xl p-6 text-center bg-slate-950/50 transition-all">
              <div className="flex flex-col items-center justify-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">
                    {mode === 'ai'
                      ? 'Upload 1 or Multiple Screenshots'
                      : 'Upload Receipt Photo(s) (Optional)'}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5 max-w-md mx-auto">
                    Paytm, GPay, Porter order + Payment SS (for extra tip/waiting/loading), Metro, or Bill
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Take Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Images className="w-3.5 h-3.5" />
                    Browse Gallery (Multi-Select)
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Thumbnail Strip & Add More Controls */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {selectedPhotos.map((photo, index) => (
                    <div
                      key={photo.id}
                      className="relative group rounded-xl overflow-hidden bg-slate-900 border border-slate-800 aspect-[4/3] flex items-center justify-center"
                    >
                      <img
                        src={photo.previewUrl}
                        alt={`Screenshot ${index + 1}`}
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-semibold text-sky-300">
                        SS #{index + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(photo.id)}
                        className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-950/85 hover:bg-rose-600 text-slate-300 hover:text-white flex items-center justify-center transition-colors border border-slate-700"
                        title="Remove this photo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}

                  {/* Add Another Screenshot Tile */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-xl border-2 border-dashed border-slate-800 hover:border-sky-500/60 bg-slate-900/40 hover:bg-slate-900/80 aspect-[4/3] flex flex-col items-center justify-center gap-1.5 text-slate-400 hover:text-sky-300 transition-all p-2"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-[11px] font-medium text-center leading-tight">
                      Add 2nd SS / Payment Photo
                    </span>
                  </button>
                </div>

                {/* Action Strip below thumbnails */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                  <div className="text-xs text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {selectedPhotos.length === 1
                        ? '1 image ready for Google Drive'
                        : `${selectedPhotos.length} images ready — all will upload to Google Drive`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center gap-1 transition-colors"
                    >
                      <Camera className="w-3 h-3" />
                      Camera
                    </button>
                    {mode === 'ai' && multiPhotoDecision !== 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleAIAnalyze()}
                        disabled={isAnalyzing}
                        className="py-1.5 px-3 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-300 text-[11px] font-medium flex items-center gap-1.5 transition-all disabled:opacity-50"
                      >
                        <Sparkles className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
                        {isAnalyzing ? 'Scanning...' : 'Re-scan with AI'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* SAME ORDER PROMPT CARD (Whenever 2+ photos are attached) */}
              {selectedPhotos.length >= 2 && multiPhotoDecision === 'pending' && (
                <div className="p-4 rounded-2xl bg-sky-500/15 border border-sky-400/50 shadow-lg space-y-3 animate-in fade-in duration-150">
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-sky-500/25 border border-sky-400/40 text-sky-300 flex items-center justify-center shrink-0">
                      <Images className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">
                        Are these {selectedPhotos.length} screenshots for the same order?
                      </h4>
                      <p className="text-xs text-sky-200/85 mt-0.5 leading-relaxed">
                        For example, a <strong>Porter / Delivery order (₹750)</strong> + a{' '}
                        <strong>Payment App screenshot (₹800 with tip/waiting/loading)</strong>.
                        If Yes, we will count the <strong>Payment App amount</strong> as the expense and upload <strong>all {selectedPhotos.length} screenshots</strong> to Drive.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleConfirmSameOrder}
                      className="py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shadow-md shadow-sky-600/30 flex items-center justify-center gap-1.5 transition-all active:scale-[0.99]"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Yes — Same Order (1 Expense)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmSeparateOrders}
                      className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.99]"
                    >
                      <Layers className="w-4 h-4 text-slate-400" />
                      <span>No — Separate Orders (One by One)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Same-order confirmed badge */}
              {selectedPhotos.length >= 2 && multiPhotoDecision === 'same_order' && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      <strong>Same Order Mode:</strong> Both/all {selectedPhotos.length} screenshots linked to this expense & Drive folder.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMultiPhotoDecision('pending')}
                    className="text-[11px] text-sky-300 hover:underline shrink-0"
                  >
                    Change
                  </button>
                </div>
              )}
            </div>
          )}

          {isAnalyzing && (
            <div className="mt-3 p-3 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-300 text-xs flex items-center gap-2.5 animate-pulse">
              <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                {selectedPhotos.length > 1
                  ? `Gemini AI is comparing all ${selectedPhotos.length} screenshots to extract the final paid amount...`
                  : 'Gemini AI is reading receipt details, remarks, amount, and dates...'}
              </span>
            </div>
          )}

          {/* Detected Multi-Image Amount Breakdown & 1-Tap Override Chips */}
          {detectedAmounts.length > 1 && (
            <div className="mt-3 p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2 text-sky-200">
                <span className="font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                  Detected Amounts Across Screenshots
                </span>
                {amountSelectionReason && (
                  <span className="text-[11px] text-emerald-300 font-medium">
                    {amountSelectionReason}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {detectedAmounts.map((item) => {
                  if (item.amount === null || item.amount === undefined) return null;
                  const isActive = parseFloat(amount) === item.amount;
                  return (
                    <button
                      key={`${item.image_index}-${item.label}`}
                      type="button"
                      onClick={() => setAmount(item.amount!.toString())}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-all flex items-center gap-1.5 ${
                        isActive
                          ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-sky-500'
                      }`}
                    >
                      <span>
                        SS #{item.image_index} ({item.label}):
                      </span>
                      <span className="font-mono font-bold">{formatINR(item.amount)}</span>
                      {isActive && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
                    </button>
                  );
                })}
                {numericDetected.length >= 2 && sumOfDetected > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmount(sumOfDetected.toString())}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-all flex items-center gap-1.5 ${
                      parseFloat(amount) === sumOfDetected
                        ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-sky-500'
                    }`}
                  >
                    <span>Sum Both:</span>
                    <span className="font-mono font-bold">{formatINR(sumOfDetected)}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {detectedRemarkNote && (
            <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Detected Note / Summary: </span>
                <span className="italic">"{detectedRemarkNote}"</span> (Pre-filled as description)
              </div>
            </div>
          )}
        </div>

        {/* Form Fields Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Target Company & Project Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:col-span-2 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 min-w-0">
                  <Building2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">Target Company *</span>
                </label>
                {companyId && (
                  <a
                    href={`https://docs.google.com/spreadsheets/d/${effectiveCompanies.find((c) => c.id === companyId)?.google_sheet_id || '1hqdEGXo2GcsJrB49z_DKivLayQUzqq3x8hOzw8tc9Fk'}/edit`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[10px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 shrink-0"
                    title="Open company Google Sheet"
                  >
                    <span>Google Sheet</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
              </div>
              <select
                required
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
              >
                {effectiveCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                  <span className="truncate">Assign to Projects (Optional)</span>
                </label>
                {projectIds.length > 1 && (
                  <span className="text-[10px] text-purple-300 font-medium shrink-0">
                    {projectIds.length} projects
                  </span>
                )}
              </div>
              <ProjectMultiSelect
                projects={projects}
                selectedIds={projectIds}
                onChange={setProjectIds}
                companies={effectiveCompanies}
                activeCompanyId={companyId}
              />
            </div>
          </div>

          {/* Amount (INR) */}
          <div className="min-w-0 sm:col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <IndianRupee className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Amount (INR ₹) *</span>
              </label>
              {isFieldLowConfidence('amount') && (
                <span className="text-[10px] text-amber-400 font-medium">Verify Amount</span>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-2.5 text-slate-500 text-sm font-semibold">₹</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`w-full min-w-0 bg-slate-950/70 border rounded-xl pl-8 pr-4 py-2.5 text-sm text-white font-mono font-medium focus:outline-none transition-colors ${
                  isFieldLowConfidence('amount')
                    ? 'border-amber-500/60 focus:border-amber-400'
                    : 'border-slate-800 focus:border-sky-500'
                }`}
              />
            </div>
          </div>

          {/* Category */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Expense Category *</span>
              </label>
            </div>
            <select
              value={category}
              onChange={(e) => {
                const nextCat = e.target.value;
                setCategory(nextCat);
                const matched = effectiveCategories.find((c) => c.name === nextCat);
                setSubCategory(matched?.sub_categories?.[0] || '');
              }}
              className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
            >
              {Array.from(
                new Set([
                  ...effectiveCategories.map((c) => c.name),
                  ...(category ? [category] : []),
                ])
              ).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Sub-Category */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Sub-Category</span>
              </label>
            </div>
            {(() => {
              const catObj = effectiveCategories.find((c) => c.name === category);
              const subList = Array.from(
                new Set([
                  ...(catObj?.sub_categories || []),
                  ...(subCategory ? [subCategory] : []),
                ])
              );
              if (subList.length > 0) {
                return (
                  <select
                    value={subCategory}
                    onChange={(e) => setSubCategory(e.target.value)}
                    className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
                  >
                    <option value="">General / None</option>
                    {subList.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                );
              }
              return (
                <input
                  type="text"
                  placeholder="Optional sub-category"
                  value={subCategory}
                  onChange={(e) => setSubCategory(e.target.value)}
                  className="w-full min-w-0 bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              );
            })()}
          </div>

          {/* Date Picker (Supports past dates & times) */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Date (Historical Supported) *</span>
              </label>
            </div>
            <input
              type="date"
              required
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="w-full min-w-0 max-w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          {/* Time Picker */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Time *</span>
              </label>
            </div>
            <input
              type="time"
              required
              value={expenseTime}
              onChange={(e) => setExpenseTime(e.target.value)}
              className="w-full min-w-0 max-w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          {/* Payment Type */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-sky-400" />
                <span>Type of Payment *</span>
              </label>
            </div>
            <select
              value={paymentType}
              onChange={(e) => setPaymentType(e.target.value as PaymentMethod)}
              className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
            >
              {PAYMENT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </div>

          {/* Paid From (Personal vs Petty Cash) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Coins className="w-3.5 h-3.5 text-sky-400" />
                <span>Paid From *</span>
              </label>
              <span className="text-[11px] text-slate-500">For reimbursement tracking</span>
            </div>
            <select
              value={paidFrom}
              onChange={(e) => setPaidFrom(e.target.value as PaidFromSource)}
              className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
            >
              {PAID_FROM_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </select>
          </div>

          {/* Merchant / Payee */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Merchant / Person Paid
              </label>
              {isFieldLowConfidence('merchant_or_payee') && (
                <span className="text-[10px] text-amber-400 font-medium">Verify</span>
              )}
            </div>
            <input
              type="text"
              placeholder="e.g. Porter, Chai Wala, Uber, DMRC"
              value={merchantOrPayee}
              onChange={(e) => setMerchantOrPayee(e.target.value)}
              className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          {/* Payment ID / UTR / Order ID */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Payment ID / UTR / Ref No.
              </label>
              {isFieldLowConfidence('payment_id') && (
                <span className="text-[10px] text-amber-400 font-medium">Optional</span>
              )}
            </div>
            <input
              type="text"
              placeholder="e.g. 433123891024 or Order ID"
              value={paymentId}
              onChange={(e) => setPaymentId(e.target.value)}
              className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          {/* Description / Reason (Span 2) */}
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-sky-400" />
                <span>Description / Reason *</span>
              </label>
              <span className="text-[11px] text-slate-500">
                Includes extra charges / remarks if any
              </span>
            </div>
            <textarea
              required
              rows={2}
              placeholder="e.g. Porter delivery (Order ₹750 + ₹50 extra loading/waiting)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 resize-none"
            />
          </div>
        </div>

        {/* Submit Action */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={isSubmitting || isAnalyzing || (multiPhotoDecision === 'pending' && selectedPhotos.length > 1)}
            className="w-full py-3.5 px-6 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] text-white font-semibold text-sm shadow-xl shadow-sky-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>
                  {selectedPhotos.length > 1
                    ? `Uploading ${selectedPhotos.length} Screenshots & Syncing...`
                    : 'Saving & Syncing to Google Sheets...'}
                </span>
              </>
            ) : multiPhotoDecision === 'pending' && selectedPhotos.length > 1 ? (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-300" />
                <span>Confirm Above: Same Order or Separate?</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {queuedPhotos.length > 0
                    ? `Save Expense & Load Next (${queuedPhotos.length} left)`
                    : selectedPhotos.length > 1
                    ? `Save Expense & Upload All ${selectedPhotos.length} SS to Drive`
                    : 'Save Expense & Sync to Google Sheets'}
                </span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
