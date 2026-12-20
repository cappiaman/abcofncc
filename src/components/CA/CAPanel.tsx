// ==============================================================================
// CHARTERED ACCOUNTANT (CA) & INDIAN GOVT TAX COMPLIANCE PANEL
// Generates ITR / GST / Tally / MCA Audit Exports, Official Letterhead CA Report
// PDFs, Sec. 40A(3) Cash Checks, Voucher Register (incl. Revoked Audit Trail),
// and 1-Click Outlook Email / WhatsApp PDF Package Dispatch
// ==============================================================================

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeIndianRupee,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Mail,
  MessageSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Company, DEFAULT_COMPANIES, Expense, Reimbursement } from '../../types';
import { buildCaReportPdf, generateCaReportPdf } from '../../lib/caReportPdf';
import { generateNextDocumentNumber } from '../../lib/docNumbers';
import { getDigitalSignatureEmailFooter } from '../../lib/reimbursementPdf';
import {
  fetchCommsStatus,
  launchWhatsAppWithPdfFallback,
  sendOutlookWithPdf,
  sendWhatsAppWithPdf,
  sharePdfNatively,
} from '../../lib/comms';
import { getIndianFinancialYear, isSection40A3CashRisk, mapToIndianTaxHead } from '../../lib/indianTaxHeads';
import { formatDate, formatINR } from '../../lib/utils';

interface CAPanelProps {
  expenses: Expense[];
  reimbursements: Reimbursement[];
  companies: Company[];
  selectedCompanyId?: string;
  onOpenIntegrationsSetup?: () => void;
}

type PeriodPreset =
  | 'this_month'
  | 'last_month'
  | 'fy_2026_27'
  | 'fy_2025_26'
  | 'q3_oct_dec'
  | 'all'
  | 'custom';

export const CAPanel: React.FC<CAPanelProps> = ({
  expenses,
  reimbursements,
  companies,
  selectedCompanyId,
  onOpenIntegrationsSetup,
}) => {
  const { profile, user } = useAuth();
  const effectiveCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const [companyFilter, setCompanyFilter] = useState<string>(selectedCompanyId || '');
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // CA Quick Send Modal
  const [caSendModal, setCaSendModal] = useState<'outlook' | 'whatsapp' | null>(null);
  const [toEmail, setToEmail] = useState('');
  const [toPhone, setToPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [isSendingPkg, setIsSendingPkg] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [commsStatus, setCommsStatus] = useState<any>(null);

  const selectedCompany =
    effectiveCompanies.find((c) => c.id === companyFilter) || effectiveCompanies[0];

  const { dateStart, dateEnd, periodLabel, fyLabel } = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();

    if (periodPreset === 'this_month') {
      const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
      const end = new Date(y, m + 1, 0).toISOString().slice(0, 10);
      return {
        dateStart: start,
        dateEnd: end,
        periodLabel: `${formatDate(start)} to ${formatDate(end)}`,
        fyLabel: getIndianFinancialYear(start),
      };
    }
    if (periodPreset === 'last_month') {
      const prev = new Date(y, m - 1, 1);
      const start = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-01`;
      const end = new Date(y, m, 0).toISOString().slice(0, 10);
      return {
        dateStart: start,
        dateEnd: end,
        periodLabel: `${formatDate(start)} to ${formatDate(end)}`,
        fyLabel: getIndianFinancialYear(start),
      };
    }
    if (periodPreset === 'fy_2026_27') {
      return {
        dateStart: '2026-04-01',
        dateEnd: '2027-03-31',
        periodLabel: '01 Apr 2026 to 31 Mar 2027',
        fyLabel: 'FY 2026-27',
      };
    }
    if (periodPreset === 'fy_2025_26') {
      return {
        dateStart: '2025-04-01',
        dateEnd: '2026-03-31',
        periodLabel: '01 Apr 2025 to 31 Mar 2026',
        fyLabel: 'FY 2025-26',
      };
    }
    if (periodPreset === 'q3_oct_dec') {
      return {
        dateStart: '2026-10-01',
        dateEnd: '2026-12-31',
        periodLabel: '01 Oct 2026 to 31 Dec 2026',
        fyLabel: 'FY 2026-27 (Q3)',
      };
    }
    if (periodPreset === 'custom') {
      return {
        dateStart: customStart,
        dateEnd: customEnd,
        periodLabel:
          customStart || customEnd
            ? `${customStart ? formatDate(customStart) : 'Start'} to ${
                customEnd ? formatDate(customEnd) : 'Today'
              }`
            : 'Custom Range',
        fyLabel: customStart ? getIndianFinancialYear(customStart) : 'Custom FY',
      };
    }
    return {
      dateStart: '',
      dateEnd: '',
      periodLabel: 'All Recorded Dates',
      fyLabel: 'All Financial Years',
    };
  }, [periodPreset, customStart, customEnd]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (companyFilter && e.company_id !== companyFilter) return false;
      if (dateStart && e.expense_date < dateStart) return false;
      if (dateEnd && e.expense_date > dateEnd) return false;
      return true;
    });
  }, [expenses, companyFilter, dateStart, dateEnd]);

  const filteredVouchers = useMemo(() => {
    return reimbursements.filter((r) => {
      if (companyFilter && r.company_id !== companyFilter) return false;
      if (dateStart && r.payment_date < dateStart) return false;
      if (dateEnd && r.payment_date > dateEnd) return false;
      return true;
    });
  }, [reimbursements, companyFilter, dateStart, dateEnd]);

  const activeVouchers = filteredVouchers.filter((r) => r.status !== 'cancelled');
  const revokedVouchers = filteredVouchers.filter((r) => r.status === 'cancelled');

  const voucherCodeById = useMemo(() => {
    const map = new Map<string, Reimbursement>();
    reimbursements.forEach((r) => map.set(r.id, r));
    return map;
  }, [reimbursements]);

  const totalExpenseAmt = filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const cash40A3Risks = filteredExpenses.filter(isSection40A3CashRisk);
  const withProofCount = filteredExpenses.filter(
    (e) =>
      e.drive_file_url ||
      e.drive_file_id ||
      e.receipt_image_path ||
      (e.receipt_attachments && e.receipt_attachments.length > 0)
  ).length;
  const proofPct =
    filteredExpenses.length > 0 ? Math.round((withProofCount / filteredExpenses.length) * 100) : 100;
  const activeVouchersTotal = activeVouchers.reduce((s, r) => s + Number(r.total_amount || 0), 0);

  // Accounting Head Breakdown (Tally / ITR Schedule P&L)
  const headBreakdown = useMemo(() => {
    const map: Record<
      string,
      {
        tallyHead: string;
        itrSection: string;
        complianceNote: string;
        count: number;
        total: number;
        settledOrCoPaid: number;
        unpaid: number;
      }
    > = {};

    filteredExpenses.forEach((exp) => {
      const info = mapToIndianTaxHead(exp.category);
      const amt = Number(exp.amount || 0);
      const isPaid =
        exp.paid_from === 'Company Account' ||
        exp.paid_from === 'Company Petty Cash' ||
        exp.reimbursement_status === 'reimbursed';

      if (!map[info.tallyHead]) {
        map[info.tallyHead] = {
          tallyHead: info.tallyHead,
          itrSection: info.itrSection,
          complianceNote: info.complianceNote,
          count: 0,
          total: 0,
          settledOrCoPaid: 0,
          unpaid: 0,
        };
      }
      map[info.tallyHead].count += 1;
      map[info.tallyHead].total += amt;
      if (isPaid) {
        map[info.tallyHead].settledOrCoPaid += amt;
      } else {
        map[info.tallyHead].unpaid += Math.max(0, amt - Number(exp.reimbursed_amount || 0));
      }
    });

    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [filteredExpenses]);

  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const downloadCsv = (filename: string, headers: string[], rows: unknown[][]) => {
    const csv = [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join(
      '\n'
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Export 1: Indian CA Statutory / Tally / ITR Audit Ledger CSV
  const handleExportCaLedgerCsv = () => {
    const headers = [
      'Financial Year',
      'Receipt / Voucher Code',
      'Expense Date',
      'Entity / Company',
      'Tally / ITR Accounting Head',
      'ITR Section',
      'Category',
      'Sub Category',
      'Vendor / Payee',
      'Narration / Description',
      'Payment Mode',
      'Paid From Source',
      'Bank / UPI UTR Ref',
      'Amount (INR)',
      'Sec 40A(3) Cash >10k Flag',
      'Admin Review Status',
      'Settlement Status',
      'Reimbursement Voucher Code',
      'Payout UTR',
      'Drive Receipt Proof URL',
    ];
    const rows = filteredExpenses.map((e) => {
      const mapped = mapToIndianTaxHead(e.category);
      const rmb = e.reimbursement_id ? voucherCodeById.get(e.reimbursement_id) : undefined;
      const settlementState =
        e.reimbursement_status === 'reimbursed'
          ? 'Reimbursed (Settled)'
          : e.paid_from === 'Company Account' || e.paid_from === 'Company Petty Cash'
          ? 'Paid Directly by Company'
          : e.review_status === 'approved'
          ? 'Approved • Pending Payout'
          : 'Pending Review / Unpaid';
      return [
        getIndianFinancialYear(e.expense_date),
        e.receipt_code,
        e.expense_date,
        e.company?.name || '',
        mapped.tallyHead,
        mapped.itrSection,
        e.category,
        e.sub_category || '',
        e.merchant_or_payee,
        e.description,
        e.payment_type,
        e.paid_from,
        e.payment_id || '',
        Number(e.amount || 0).toFixed(2),
        isSection40A3CashRisk(e) ? 'FLAGGED (>10000 CASH)' : 'OK',
        e.review_status || 'pending',
        settlementState,
        rmb && rmb.status !== 'cancelled' ? rmb.voucher_code : '',
        rmb && rmb.status !== 'cancelled' ? rmb.payment_reference : '',
        e.drive_file_url || '',
      ];
    });
    const code = selectedCompany?.code || 'ALL';
    downloadCsv(`CA_ITR_Audit_Ledger_${code}_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  // Export 2: Settlement Voucher Register CSV (includes Revoked Audit Trail)
  const handleExportVoucherRegisterCsv = () => {
    const headers = [
      'Voucher Code',
      'Voucher Status',
      'Company',
      'Payment Date',
      'Recipient Name',
      'Role / Category',
      'Recipient Email',
      'Payment Method',
      'Paid From',
      'Bank UTR / Ref',
      'Total Amount (INR)',
      'Bills Count',
      'Settled Expense Codes',
      'Approved By',
      'Revoked By',
      'Revoked At',
      'Revoke Reason',
      'Payout Slip Drive URL',
    ];
    const rows = filteredVouchers.map((r) => [
      r.voucher_code,
      r.status === 'cancelled' ? 'REVOKED / CANCELLED' : 'SETTLED',
      r.company?.name || effectiveCompanies.find((c) => c.id === r.company_id)?.name || '',
      r.payment_date,
      r.recipient_name,
      r.recipient_role_label,
      r.recipient_email || '',
      r.payment_method,
      r.paid_from,
      r.payment_reference || '',
      Number(r.total_amount || 0).toFixed(2),
      r.expense_count,
      (r.allocations || []).map((a) => a.receipt_code).join('; '),
      r.approved_by_name,
      r.revoked_by_name || '',
      r.revoked_at || '',
      r.revoke_reason || '',
      r.payment_slip_drive_url || '',
    ]);
    const code = selectedCompany?.code || 'ALL';
    downloadCsv(
      `CA_Settlement_Vouchers_${code}_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
  };

  const handleDownloadCaPdf = async () => {
    setIsExportingPdf(true);
    try {
      const targetComp = companyFilter ? selectedCompany : undefined;
      const docNumber = await generateNextDocumentNumber(
        'ca_report',
        targetComp?.code || 'ALL',
        new Date().toISOString().slice(0, 10)
      );
      await generateCaReportPdf({
        company: targetComp,
        docNumber,
        periodLabel,
        financialYearLabel: fyLabel,
        expenses: filteredExpenses,
        reimbursements: filteredVouchers,
        preparedByName: profile?.full_name || user?.email || 'Admin',
      });
    } catch (err) {
      console.error('CA Report PDF error:', err);
      alert('Failed to generate Consolidated CA Statement PDF.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const openCaSendDialog = async (channel: 'outlook' | 'whatsapp') => {
    setCaSendModal(channel);
    setSendFeedback(null);
    setToEmail(selectedCompany?.ca_email || '');
    setToPhone(selectedCompany?.ca_phone || '');
    setSubject(
      `CA Statutory Expense Package — ${companyFilter ? selectedCompany?.name : 'All Entities'} (${fyLabel}: ${periodLabel})`
    );
    const signer = profile?.full_name || user?.email || 'Admin';
    const body = [
      `Dear ${selectedCompany?.ca_name || 'Chartered Accountant'},`,
      '',
      `Please find attached the Official Company Letterhead Statutory Expense Statement PDF for ITR / GST / Tally recordkeeping.`,
      `• Entity: ${companyFilter ? selectedCompany?.name : 'Ulpala Solution & Savana Force'}`,
      `• Financial Year & Period: ${fyLabel} (${periodLabel})`,
      `• Total Expenditure: ${formatINR(totalExpenseAmt)} across ${filteredExpenses.length} bills`,
      `• Settled Reimbursement Vouchers: ${activeVouchers.length} (${formatINR(activeVouchersTotal)})`,
      `• Sec. 40A(3) Cash > ₹10,000 Alerts: ${cash40A3Risks.length}`,
      `• Revoked Vouchers in Audit Log: ${revokedVouchers.length}`,
      '',
      getDigitalSignatureEmailFooter({
        signerName: signer,
        companyName: selectedCompany?.name || 'Ulpala Solution Pvt Ltd',
        documentRef: `CA-PKG-${fyLabel.replace(/\s+/g, '-')}`,
        issueDate: formatDate(new Date().toISOString().slice(0, 10)),
      }),
    ].join('\n');
    setMessageBody(body);

    const st = await fetchCommsStatus();
    setCommsStatus(st);
  };

  const handleDispatchCaPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);
    setIsSendingPkg(true);
    try {
      const targetComp = companyFilter ? selectedCompany : undefined;
      const docNumber = await generateNextDocumentNumber(
        'ca_report',
        targetComp?.code || 'ALL',
        new Date().toISOString().slice(0, 10)
      );
      const pdf = await buildCaReportPdf({
        company: targetComp,
        docNumber,
        periodLabel,
        financialYearLabel: fyLabel,
        expenses: filteredExpenses,
        reimbursements: filteredVouchers,
        preparedByName: profile?.full_name || user?.email || 'Admin',
      });

      if (caSendModal === 'outlook') {
        if (!toEmail.trim()) throw new Error('Enter CA Email address.');
        const res = await sendOutlookWithPdf({
          to: toEmail.trim(),
          subject: subject.trim(),
          bodyText: messageBody,
          attachmentName: pdf.fileName,
          attachmentBase64: pdf.base64,
        });
        setSendFeedback({
          type: 'success',
          text: `CA Package "${pdf.fileName}" emailed from ${res.sent_from} to ${toEmail.trim()}!`,
        });
      } else {
        if (!toPhone.trim()) throw new Error('Enter CA WhatsApp number.');
        if (commsStatus?.whatsapp_configured) {
          const res = await sendWhatsAppWithPdf({
            toPhone: toPhone.trim(),
            filename: pdf.fileName,
            pdfBase64: pdf.base64,
            caption: `CA Statutory Statement (${periodLabel}) — ${formatINR(totalExpenseAmt)}`,
            messageText: messageBody,
          });
          setSendFeedback({
            type: 'success',
            text: `CA Package "${pdf.fileName}" sent to CA WhatsApp (+${res.to})!`,
          });
        } else {
          await launchWhatsAppWithPdfFallback({
            toPhone: toPhone.trim(),
            blob: pdf.blob,
            fileName: pdf.fileName,
            title: subject,
            messageText: messageBody,
          });
          setSendFeedback({
            type: 'success',
            text: `WhatsApp opened with CA Package + direct download link for "${pdf.fileName}"!`,
          });
        }
      }
    } catch (err: any) {
      setSendFeedback({ type: 'error', text: err?.message || 'Failed to dispatch CA package.' });
    } finally {
      setIsSendingPkg(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[11px] font-bold tracking-wider uppercase text-sky-400 flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5" />
            <span>Indian Govt Filing • ITR • GST • Tally • MCA Audit Ready</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-white mt-0.5">
            Chartered Accountant (CA) Tax &amp; Compliance Portal
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Statutory expense grouping, Sec. 40A(3) cash checks, full audit trail (including revoked
            vouchers), and digitally signed Company Letterhead PDF statements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCaLedgerCsv}
            className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            <span>CA Audit Ledger CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportVoucherRegisterCsv}
            className="px-3 py-2 rounded-xl bg-black border border-slate-700 hover:border-sky-400 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" />
            <span>Voucher Register CSV</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCaPdf}
            disabled={isExportingPdf}
            className="fyn-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {isExportingPdf ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>CA Letterhead PDF</span>
          </button>
        </div>
      </div>

      {/* Period & Company Selector + Quick Dispatch */}
      <div className="fyn-glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Entity"
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">All Group Entities</option>
              {effectiveCompanies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} - {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Indian FY Period"
              value={periodPreset}
              onChange={(e) => setPeriodPreset(e.target.value as PeriodPreset)}
              className="bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="this_month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="q3_oct_dec">Q3 (Oct–Dec 2026)</option>
              <option value="fy_2026_27">FY 2026-27 (Apr 2026 – Mar 2027)</option>
              <option value="fy_2025_26">FY 2025-26 (Apr 2025 – Mar 2026)</option>
              <option value="all">All Recorded History</option>
              <option value="custom">Custom From → To</option>
            </select>

            {periodPreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="bg-black border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                />
                <span className="text-xs text-slate-500">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="bg-black border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openCaSendDialog('outlook')}
              className="px-3 py-2 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email CA Package (Outlook PDF)</span>
            </button>

            <button
              type="button"
              onClick={() => openCaSendDialog('whatsapp')}
              className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Send CA WhatsApp PDF</span>
            </button>
          </div>
        </div>

        <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Statement Period: <strong className="text-slate-200">{fyLabel}</strong> ({periodLabel})
          </span>
          {selectedCompany?.ca_name && (
            <span>
              Designated CA: <strong className="text-sky-300">{selectedCompany.ca_name}</strong>
              {selectedCompany.ca_email ? ` (${selectedCompany.ca_email})` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Statutory KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="fyn-glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <BadgeIndianRupee className="w-3.5 h-3.5 text-sky-400" />
            <span>Business Spend (Sec. 37)</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-white mt-1">
            {formatINR(totalExpenseAmt)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {filteredExpenses.length} expense vouchers
          </div>
        </div>

        <div
          className={`fyn-glass-card rounded-2xl p-4 ${
            cash40A3Risks.length > 0 ? 'border-amber-500/40' : ''
          }`}
        >
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            {cash40A3Risks.length > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>Sec. 40A(3) Cash (&gt;₹10k)</span>
          </div>
          <div
            className={`text-lg sm:text-xl font-bold font-mono mt-1 ${
              cash40A3Risks.length > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {cash40A3Risks.length === 0 ? 'Compliant' : `${cash40A3Risks.length} Flagged`}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {cash40A3Risks.length === 0
              ? 'Zero cash txns over ₹10,000'
              : 'Verify cash limit disallowance'}
          </div>
        </div>

        <div className="fyn-glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Paperclip className="w-3.5 h-3.5 text-sky-400" />
            <span>Supporting Proof Coverage</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-sky-300 mt-1">
            {proofPct}%
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {withProofCount} / {filteredExpenses.length} bills in Google Drive
          </div>
        </div>

        <div className="fyn-glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Settled Vouchers (Audit)</span>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-emerald-400 mt-1">
            {formatINR(activeVouchersTotal)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {activeVouchers.length} active • {revokedVouchers.length} revoked kept
          </div>
        </div>
      </div>

      {/* Statutory P&L / Tally Head Table */}
      <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-400" />
            <span>ITR / Tally Accounting Head Schedule ({headBreakdown.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Mapped to Indian Income Tax P&amp;L categories
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 bg-black/40">
                <th className="py-2.5 px-3">Accounting Head (Tally / ITR P&amp;L)</th>
                <th className="py-2.5 px-3">Statutory Note</th>
                <th className="py-2.5 px-3 text-center">Bills</th>
                <th className="py-2.5 px-3 text-right">Co. Paid / Settled</th>
                <th className="py-2.5 px-3 text-right">Unpaid Due</th>
                <th className="py-2.5 px-3 text-right">Total INR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {headBreakdown.map((h) => (
                <tr key={h.tallyHead} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-white">{h.tallyHead}</div>
                    <div className="text-[10px] text-sky-400">{h.itrSection}</div>
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-slate-400">{h.complianceNote}</td>
                  <td className="py-2.5 px-3 text-center font-mono text-slate-300">{h.count}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-400">
                    {formatINR(h.settledOrCoPaid)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-300">
                    {formatINR(h.unpaid)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-white">
                    {formatINR(h.total)}
                  </td>
                </tr>
              ))}
              {headBreakdown.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No expenses in selected period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Voucher Audit Register (Settled & Revoked) */}
      <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-sky-400" />
            <span>Settlement &amp; Revocation Audit Trail ({filteredVouchers.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            MCA / Income Tax Audit Rule: Revoked entries stay permanently logged
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 bg-black/40">
                <th className="py-2 px-3">Voucher</th>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Payee</th>
                <th className="py-2 px-3">UTR / Mode</th>
                <th className="py-2 px-3">Audit Status</th>
                <th className="py-2 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredVouchers.map((r) => {
                const isRevoked = r.status === 'cancelled';
                return (
                  <tr key={r.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-mono font-bold text-sky-400">
                      <span className={isRevoked ? 'line-through text-rose-400' : ''}>
                        {r.voucher_code}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{formatDate(r.payment_date)}</td>
                    <td className="py-2.5 px-3 text-white">{r.recipient_name}</td>
                    <td className="py-2.5 px-3 text-slate-400 font-mono">
                      {r.payment_method} {r.payment_reference ? `• ${r.payment_reference}` : ''}
                    </td>
                    <td className="py-2.5 px-3">
                      {isRevoked ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          REVOKED ({r.revoke_reason || 'Reversed'})
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          SETTLED • VALID
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-white">
                      {formatINR(r.total_amount)}
                    </td>
                  </tr>
                );
              })}
              {filteredVouchers.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    No settlement vouchers in selected period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CA Package Dispatch Modal */}
      {caSendModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-900/70">
              <div className="text-sm font-bold text-white flex items-center gap-2">
                {caSendModal === 'outlook' ? (
                  <Mail className="w-4 h-4 text-sky-400" />
                ) : (
                  <MessageSquare className="w-4 h-4 text-emerald-400" />
                )}
                <span>
                  Send CA Statutory Package via {caSendModal === 'outlook' ? 'Outlook' : 'WhatsApp'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCaSendModal(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleDispatchCaPackage} className="p-4 space-y-3 text-xs">
              {caSendModal === 'outlook' &&
                !(commsStatus?.email_ready || commsStatus?.outlook_connected) && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Configure Easy SMTP, Resend, or Outlook OAuth in Admin Dashboard to attach the PDF automatically.
                  </span>
                  {onOpenIntegrationsSetup && (
                    <button
                      type="button"
                      onClick={() => {
                        setCaSendModal(null);
                        onOpenIntegrationsSetup();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-400 text-black font-bold text-[11px]"
                    >
                      Configure →
                    </button>
                  )}
                </div>
              )}

              {caSendModal === 'outlook' ? (
                <>
                  <div>
                    <label className="block text-slate-400 font-semibold mb-1">CA Email</label>
                    <input
                      type="text"
                      value={toEmail}
                      onChange={(e) => setToEmail(e.target.value)}
                      placeholder="ca@firm.com"
                      className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-semibold mb-1">Subject</label>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-slate-400 font-semibold mb-1">
                    CA WhatsApp Number
                  </label>
                  <input
                    type="text"
                    value={toPhone}
                    onChange={(e) => setToPhone(e.target.value)}
                    placeholder="+9198..."
                    className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Message (Includes Digital Signature &amp; IT Act 2000 Undertaking)
                </label>
                <textarea
                  rows={6}
                  value={messageBody}
                  onChange={(e) => setMessageBody(e.target.value)}
                  className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
                />
              </div>

              {sendFeedback && (
                <div
                  className={`p-3 rounded-xl border ${
                    sendFeedback.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                  }`}
                >
                  {sendFeedback.text}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={async () => {
                    const pdf = await buildCaReportPdf({
                      company: companyFilter ? selectedCompany : undefined,
                      periodLabel,
                      financialYearLabel: fyLabel,
                      expenses: filteredExpenses,
                      reimbursements: filteredVouchers,
                      preparedByName: profile?.full_name || user?.email || 'Admin',
                    });
                    await sharePdfNatively({
                      blob: pdf.blob,
                      fileName: pdf.fileName,
                      title: subject,
                      text: messageBody,
                    });
                  }}
                  className="px-3 py-2 rounded-xl bg-black border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>Share PDF File</span>
                </button>

                <button
                  type="submit"
                  disabled={
                    isSendingPkg ||
                    (caSendModal === 'outlook' &&
                      !(commsStatus?.email_ready || commsStatus?.outlook_connected))
                  }
                  className="fyn-btn-primary px-4 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {isSendingPkg ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Send CA PDF via {caSendModal === 'outlook' ? 'Outlook' : 'WhatsApp'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
