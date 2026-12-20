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
  const contentWidth = pageWidth - margin * 2;
  const topY = branding.topMarginMm;
  const maxBodyY = pageHeight - branding.bottomMarginMm;

  const paintLetterhead = () => {
    if (letterheadImg) {
      doc.addImage(letterheadImg.dataUrl, 'JPEG', 0, 0, pageWidth, pageHeight);
    } else {
      doc.setFillColor(10, 10, 10);
      doc.rect(0, 0, pageWidth, 26, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(company?.name || 'Company Expenditure Statement', margin, 16);
    }
  };

  paintLetterhead();

  const totalAmount = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const sec40a3Flagged = expenses.filter(isSection40A3CashRisk);
  const activeVouchers = reimbursements.filter((r) => r.status !== 'cancelled');
  const revokedVouchers = reimbursements.filter((r) => r.status === 'cancelled');
  const todayStr = new Date().toISOString().slice(0, 10);

  let y = topY;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, contentWidth, 18, 2, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('CHARTERED ACCOUNTANT STATUTORY EXPENSE STATEMENT', margin + 4, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(186, 230, 253);
  doc.text(
    `${company?.name || 'All Group Companies'}${
      docNumber ? `   |   Report No: ${docNumber}` : ''
    }   |   ${financialYearLabel}   |   Period: ${periodLabel}`,
    margin + 4,
    y + 13.5
  );

  doc.setFillColor(2, 132, 199);
  doc.roundedRect(pageWidth - margin - 46, y + 2.5, 43, 13, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.setTextColor(224, 242, 254);
  doc.text('TOTAL EXPENDITURE', pageWidth - margin - 24.5, y + 6.5, { align: 'center' });
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text(formatPdfINR(totalAmount), pageWidth - margin - 24.5, y + 12.5, { align: 'center' });

  y += 22;

  // Entity & Compliance Summary Box
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentWidth, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(`Prepared For CA: ${company?.ca_name || 'Chartered Accountant'}`, margin + 4, y + 6);
  doc.text(`Issue Date: ${formatDate(todayStr)}`, pageWidth - margin - 4, y + 6, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `CA Email: ${company?.ca_email || '-'}   |   Total Vouchers: ${expenses.length} Bills / ${
      activeVouchers.length
    } Settled Batches (${revokedVouchers.length} Revoked)`,
    margin + 4,
    y + 12
  );
  doc.text(
    `Sec. 40A(3) Cash > Rs. 10,000 Check: ${
      sec40a3Flagged.length === 0
        ? '100% Compliant (0 cash payments > Rs. 10,000)'
        : `${sec40a3Flagged.length} Cash txn(s) flagged for review`
    }   |   Authorised By: ${preparedByName}`,
    margin + 4,
    y + 18
  );

  y += 28;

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

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Summary by Statutory Accounting Head (ITR / Tally P&L Grouping)', margin, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { top: topY, bottom: branding.bottomMarginMm + 4, left: margin, right: margin },
    didDrawPage: (d) => {
      if (d.pageNumber > 1) paintLetterhead();
    },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.2, fontStyle: 'bold' },
    bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.8 },
    head: [['Tally / P&L Accounting Head', 'ITR Section / Classification', 'Bills', 'Settled / Co. Paid', 'Total Amount']],
    body: Object.entries(headTotals)
      .sort((a, b) => b[1].total - a[1].total)
      .map(([head, info]) => [
        head,
        info.itrSection,
        String(info.count),
        formatPdfINR(info.paid),
        formatPdfINR(info.total),
      ]),
    columnStyles: {
      2: { halign: 'center', cellWidth: 12 },
      3: { halign: 'right', cellWidth: 32 },
      4: { halign: 'right', cellWidth: 32, fontStyle: 'bold' },
    },
  });

  const tableEndY = (doc as any).lastAutoTable?.finalY || y + 30;
  let sigY = tableEndY + 5;
  if (sigY + 62 > maxBodyY) {
    doc.addPage();
    paintLetterhead();
    sigY = topY;
  }

  // Legal Statutory Undertaking + Director Signature Row
  const leftW = contentWidth * 0.56;
  const rightW = contentWidth * 0.41;
  const rightX = margin + leftW + contentWidth * 0.03;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, sigY, leftW, 56, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('STATUTORY COMPLIANCE & TERMS (INCOME TAX ACT, 1961 / MCA)', margin + 3, sigY + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  const terms = [
    `1. Sec. 37(1) Declaration: All listed business expenses are wholly & exclusively for ${
      company?.name || 'the Company'
    } operations; original vouchers/UPI proofs are stored in Drive.`,
    `2. Sec. 40A(3) & TDS (194C/194J): Cash payments above Rs. 10,000/day & contractor thresholds are flagged for statutory verification before ITR/GST-3B filing.`,
    `3. Digital Audit Trail (IT Act, 2000 Sec. 3A/5): Electronic records include settled & revoked vouchers without deletion. Date of issue: ${formatDate(
      todayStr
    )}. Jurisdiction: New Delhi.`,
  ];
  let ty = sigY + 10.5;
  for (const t of terms) {
    const lines = doc.splitTextToSize(t, leftW - 6);
    doc.text(lines, margin + 3, ty);
    ty += lines.length * 3 + 1.5;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(rightX, sigY, rightW, 56, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${(company?.name || 'Ulpala Solution Pvt Ltd').toUpperCase()}`, rightX + rightW / 2, sigY + 6.5, {
    align: 'center',
  });

  if (branding.useAbcStyle && sigAmanImg && sigAnishaImg) {
    const hw = (rightW - 6) / 2;
    const sc1 = Math.min(hw / sigAmanImg.width, 15 / sigAmanImg.height);
    const sc2 = Math.min(hw / sigAnishaImg.width, 15 / sigAnishaImg.height);
    doc.addImage(sigAmanImg.dataUrl, 'JPEG', rightX + 2 + (hw - sigAmanImg.width * sc1) / 2, sigY + 14, sigAmanImg.width * sc1, sigAmanImg.height * sc1);
    doc.addImage(sigAnishaImg.dataUrl, 'JPEG', rightX + 4 + hw + (hw - sigAnishaImg.width * sc2) / 2, sigY + 14, sigAnishaImg.width * sc2, sigAnishaImg.height * sc2);
    doc.setFontSize(6.6);
    doc.text('Aman Yadav (Dir.)', rightX + 2 + hw / 2, sigY + 38, { align: 'center' });
    doc.text('Anisha S. R. (Dir.)', rightX + 4 + hw + hw / 2, sigY + 38, { align: 'center' });
  } else if (sigAmanImg) {
    const sc = Math.min((rightW - 14) / sigAmanImg.width, 19 / sigAmanImg.height);
    const dw = sigAmanImg.width * sc;
    const dh = sigAmanImg.height * sc;
    doc.addImage(sigAmanImg.dataUrl, 'JPEG', rightX + (rightW - dw) / 2, sigY + 12, dw, dh);
    doc.setFontSize(7.8);
    doc.text('Aman Yadav', rightX + rightW / 2, sigY + 38, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text('Authorised Signatory / Director', rightX + rightW / 2, sigY + 42.5, { align: 'center' });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${formatDate(todayStr)}  |  Verified: ${preparedByName}`, rightX + rightW / 2, sigY + 49, {
    align: 'center',
  });
  doc.setTextColor(2, 132, 199);
  doc.text(`Digital Audit Seal • IT Act 2000`, rightX + rightW / 2, sigY + 53, { align: 'center' });

  // Page 2: Itemized Expense Register
  doc.addPage();
  paintLetterhead();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Itemized Business Expenditure Ledger (${expenses.length} Transactions)`, margin, topY);

  autoTable(doc, {
    startY: topY + 3,
    margin: { top: topY, bottom: branding.bottomMarginMm + 4, left: margin, right: margin },
    didDrawPage: (d) => {
      if (d.pageNumber > 1) paintLetterhead();
    },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 6.8, fontStyle: 'bold' },
    bodyStyles: { fontSize: 6.4, textColor: [30, 41, 59], cellPadding: 1.6 },
    head: [['Voucher', 'Date / FY', 'Tally / ITR Head', 'Payee & Narration', 'Mode / UTR', 'Status', 'Amount']],
    body: expenses.map((e) => {
      const head = mapToIndianTaxHead(e.category).tallyHead;
      const statusTxt =
        e.reimbursement_status === 'reimbursed'
          ? 'Reimbursed'
          : e.paid_from === 'Company Account' || e.paid_from === 'Company Petty Cash'
          ? 'Co. Paid'
          : e.review_status === 'approved'
          ? 'Appr. Due'
          : 'Pending';
      return [
        e.receipt_code,
        `${formatDate(e.expense_date)}\n${getIndianFinancialYear(e.expense_date)}`,
        `${head}${isSection40A3CashRisk(e) ? '\n[40A(3) ALERT]' : ''}`,
        `${e.merchant_or_payee || '-'}\n${(e.description || '').slice(0, 48)}`,
        `${e.payment_type}\n${e.payment_id || '-'}`,
        statusTxt,
        formatPdfINR(e.amount),
      ];
    }),
    columnStyles: {
      0: { cellWidth: 26, fontStyle: 'bold' },
      1: { cellWidth: 20 },
      5: { cellWidth: 18 },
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
