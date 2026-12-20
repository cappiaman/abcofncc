// ==============================================================================
// CONSOLIDATED CHARTERED ACCOUNTANT (CA) & INDIAN GOVT FILING STATEMENT PDF
// Official Company Letterhead, Accounting Head Summary (ITR / Tally),
// Sec. 40A(3) Cash Compliance Check, Director Wet Signature + Date,
// Digital Verification Block (IT Act 2000), & Legal Statutory Undertaking
// ==============================================================================

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Company, Expense, Reimbursement } from '../types';
import {
  BuiltReimbursementPdf,
  fetchUrlAsJpeg,
  formatPdfINR,
  resolveCompanyBranding,
} from './reimbursementPdf';
import {
  createLetterheadController,
  drawHeaderBanner,
  drawInfoCard,
  drawLegalAndSignatureRow,
  safePdfText,
} from './pdfLayout';
import {
  getIndianFinancialYear,
  isSection40A3CashRisk,
  mapToIndianTaxHead,
} from './indianTaxHeads';
import { formatDate } from './utils';

export interface BuildCaReportPdfOptions {
  company?: Company;
  docNumber?: string;
  periodLabel: string;
  financialYearLabel: string;
  expenses: Expense[];
  reimbursements: Reimbursement[];
  preparedByName: string;
}

export async function buildCaReportPdf({
  company,
  docNumber,
  periodLabel,
  financialYearLabel,
  expenses,
  reimbursements,
  preparedByName,
}: BuildCaReportPdfOptions): Promise<BuiltReimbursementPdf> {
  const branding = resolveCompanyBranding(company);
  const [letterheadImg, sigAmanImg, sigAnishaImg] = await Promise.all([
    fetchUrlAsJpeg(branding.letterheadUrl, 1600),
    fetchUrlAsJpeg(branding.sigAmanUrl, 600),
    branding.useAbcStyle ? fetchUrlAsJpeg(branding.sigAnishaUrl, 600) : Promise.resolve(null),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2; // 182mm on A4
  const topY = branding.topMarginMm;
  const bottomMargin = branding.bottomMarginMm + 4;
  const maxBodyY = pageHeight - branding.bottomMarginMm;

  const lh = createLetterheadController(
    doc,
    letterheadImg,
    company?.name || 'Company Expenditure Statement',
    margin
  );
  lh.ensureLetterhead();

  const totalAmount = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const sec40a3Flagged = expenses.filter(isSection40A3CashRisk);
  const activeVouchers = reimbursements.filter((r) => r.status !== 'cancelled');
  const revokedVouchers = reimbursements.filter((r) => r.status === 'cancelled');
  const todayStr = new Date().toISOString().slice(0, 10);

  let y = topY;
  const subtitleParts = [
    company?.name || 'All Group Companies',
    docNumber ? `Report No: ${docNumber}` : '',
    financialYearLabel,
    `Period: ${periodLabel}`,
  ].filter(Boolean);

  y = drawHeaderBanner(doc, {
    x: margin,
    y,
    width: contentWidth,
    title: 'CHARTERED ACCOUNTANT STATUTORY EXPENSE STATEMENT',
    subtitle: subtitleParts.join('  |  '),
    pillLabel: 'TOTAL EXPENDITURE',
    pillValue: formatPdfINR(totalAmount),
    bgRgb: [15, 23, 42],
    pillRgb: [2, 132, 199],
  });

  y += 4;

  // Entity & Compliance Summary Box (dynamic wrapped height)
  y = drawInfoCard(doc, {
    x: margin,
    y,
    width: contentWidth,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
    rows: [
      {
        left: {
          text: `Prepared For CA: ${company?.ca_name || 'Chartered Accountant'}`,
          bold: true,
          fontSize: 8,
        },
        right: {
          text: `Issue Date: ${formatDate(todayStr)}`,
          bold: true,
          fontSize: 8,
        },
      },
      {
        left: {
          text: `CA Email: ${company?.ca_email || '-'}`,
          fontSize: 7.5,
        },
        right: {
          text: `Total Vouchers: ${expenses.length} Bills / ${activeVouchers.length} Settled Batches (${revokedVouchers.length} Revoked)`,
          fontSize: 7.5,
        },
      },
      {
        full: {
          text: `Sec. 40A(3) Cash > Rs. 10,000 Check: ${
            sec40a3Flagged.length === 0
              ? '100% Compliant (0 cash payments > Rs. 10,000)'
              : `${sec40a3Flagged.length} Cash txn(s) flagged for review`
          }  |  Authorised By: ${preparedByName}`,
          fontSize: 7.4,
          color: sec40a3Flagged.length > 0 ? [180, 83, 9] : [51, 65, 85],
        },
      },
    ],
  });

  y += 5;

  // Summary by Indian Accounting / ITR P&L Head
  const headTotals: Record<string, { itrSection: string; count: number; total: number; paid: number }> = {};
  for (const exp of expenses) {
    const mapped = mapToIndianTaxHead(exp.category);
    const isDirectOrReimb =
      exp.paid_from === 'Company Account' ||
      exp.paid_from === 'Company Petty Cash' ||
      exp.reimbursement_status === 'reimbursed';
    const amt = Number(exp.amount || 0);
    if (!headTotals[mapped.tallyHead]) {
      headTotals[mapped.tallyHead] = { itrSection: mapped.itrSection, count: 0, total: 0, paid: 0 };
    }
    headTotals[mapped.tallyHead].count += 1;
    headTotals[mapped.tallyHead].total += amt;
    if (isDirectOrReimb) headTotals[mapped.tallyHead].paid += amt;
  }

  if (y + 20 > maxBodyY) {
    lh.addPage();
    y = topY;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Summary by Statutory Accounting Head (ITR / Tally P&L Grouping)', margin, y);
  y += 2.8;

  const summaryRows = Object.entries(headTotals)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([head, info]) => [
      safePdfText(head),
      safePdfText(info.itrSection),
      String(info.count),
      formatPdfINR(info.paid),
      formatPdfINR(info.total),
    ]);

  autoTable(doc, {
    startY: y,
    tableWidth: contentWidth,
    margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
    // MUST use willDrawPage so letterhead renders UNDERNEATH table rows, never on top
    willDrawPage: () => lh.ensureLetterhead(),
    rowPageBreak: 'avoid',
    styles: { overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.2, fontStyle: 'bold' },
    bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    head: [['Tally / P&L Accounting Head', 'ITR Section / Classification', 'Bills', 'Settled / Co. Paid', 'Total Amount']],
    body: summaryRows.length > 0 ? summaryRows : [['No transactions in selected period', '-', '0', formatPdfINR(0), formatPdfINR(0)]],
    columnStyles: {
      0: { cellWidth: 58 },
      1: { cellWidth: 48 },
      2: { halign: 'center', cellWidth: 12 },
      3: { halign: 'right', cellWidth: 32 },
      4: { halign: 'right', cellWidth: 32, fontStyle: 'bold' },
    },
  });

  const tableEndY = (doc as any).lastAutoTable?.finalY || y + 30;
  drawLegalAndSignatureRow(doc, {
    x: margin,
    y: tableEndY + 5,
    contentWidth,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
    legalTitle: 'STATUTORY COMPLIANCE & TERMS (INCOME TAX ACT, 1961 / MCA)',
    legalParagraphs: [
      `1. Sec. 37(1) Declaration: All listed business expenses are wholly & exclusively for ${
        company?.name || 'the Company'
      } operations; original vouchers/UPI proofs are stored in Drive.`,
      `2. Sec. 40A(3) & TDS (194C/194J): Cash payments above Rs. 10,000/day & contractor thresholds are flagged for statutory verification before ITR/GST-3B filing.`,
      `3. Digital Audit Trail (IT Act, 2000 Sec. 3A/5): Electronic records include settled & revoked vouchers without deletion. Date of issue: ${formatDate(
        todayStr
      )}. Jurisdiction: New Delhi.`,
    ],
    signature: {
      companyName: company?.name || 'Ulpala Solution Pvt Ltd',
      useDualSigs: Boolean(branding.useAbcStyle && sigAmanImg && sigAnishaImg),
      sigAmanImg,
      sigAnishaImg,
      dualLeftLabel: 'Aman Yadav (Dir.)',
      dualLeftSub: 'Director',
      dualRightLabel: 'Anisha S. R. (Dir.)',
      dualRightSub: 'Director',
      singleSignerName: 'Aman Yadav',
      singleSignerTitle: 'Authorised Signatory / Director',
      metaLine: `Date: ${formatDate(todayStr)}  |  Verified: ${preparedByName}`,
      authSealLine: 'Digital Audit Seal • IT Act 2000',
    },
  });

  // Page 2+: Itemized Expense Register (every continuation page paints letterhead in willDrawPage)
  lh.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const ledgerTitleLines = doc.splitTextToSize(
    safePdfText(`Itemized Business Expenditure Ledger (${expenses.length} Transactions)`),
    contentWidth
  ) as string[];
  doc.text(ledgerTitleLines, margin, topY);
  const ledgerStartY = topY + ledgerTitleLines.length * 4 + 1.5;

  autoTable(doc, {
    startY: ledgerStartY,
    tableWidth: contentWidth,
    margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
    // MUST use willDrawPage so letterhead renders UNDERNEATH continuation rows
    willDrawPage: () => lh.ensureLetterhead(),
    rowPageBreak: 'avoid',
    styles: { overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 6.6, fontStyle: 'bold', cellPadding: 1.7 },
    bodyStyles: { fontSize: 6.2, textColor: [30, 41, 59], cellPadding: 1.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    head: [['Voucher', 'Date / FY', 'Tally / ITR Head', 'Payee & Narration', 'Mode / UTR', 'Status', 'Amount']],
    body:
      expenses.length > 0
        ? expenses.map((e) => {
            const head = mapToIndianTaxHead(e.category).tallyHead;
            const statusTxt =
              e.reimbursement_status === 'reimbursed'
                ? 'Reimbursed'
                : e.paid_from === 'Company Account' || e.paid_from === 'Company Petty Cash'
                ? 'Co. Paid'
                : e.review_status === 'approved'
                ? 'Appr. Due'
                : 'Pending';
            const payeeLine = safePdfText(e.merchant_or_payee || '-');
            const descLine = safePdfText(e.description || '');
            return [
              safePdfText(e.receipt_code),
              `${formatDate(e.expense_date)}\n${getIndianFinancialYear(e.expense_date)}`,
              `${safePdfText(head)}${isSection40A3CashRisk(e) ? '\n[40A(3) ALERT]' : ''}`,
              descLine ? `${payeeLine}\n${descLine}` : payeeLine,
              `${safePdfText(e.payment_type)}\n${safePdfText(e.payment_id || '-')}`,
              statusTxt,
              formatPdfINR(e.amount),
            ];
          })
        : [['-', '-', '-', 'No expenditure records found in this period.', '-', '-', formatPdfINR(0)]],
    columnStyles: {
      0: { cellWidth: 26, fontStyle: 'bold' },
      1: { cellWidth: 19 },
      2: { cellWidth: 28 },
      3: { cellWidth: 43 },
      4: { cellWidth: 26 },
      5: { cellWidth: 16 },
      6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
    },
  });

  const safeEntity = (company?.code || 'ALL_ENTITIES').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `CA_Statutory_Report_${safeEntity}_${todayStr}.pdf`;
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.includes(',') ? dataUri.split(',').pop() || '' : dataUri;
  const blob = doc.output('blob');
  return { fileName, blob, base64 };
}

export async function generateCaReportPdf(
  options: BuildCaReportPdfOptions
): Promise<BuiltReimbursementPdf> {
  const built = await buildCaReportPdf(options);
  const url = URL.createObjectURL(built.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = built.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return built;
}
