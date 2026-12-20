// ==============================================================================
// OFFICIAL LETTERHEAD SALARY SLIP PDF GENERATOR
// Uses sequential SAL/{CO}/{FY}/{0001} numbering, Director Wet Signature + Date,
// Digital Verification Seal (IT Act 2000), and Legal Terms & Conditions
// ==============================================================================

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Company, SalarySlip } from '../types';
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
} from './pdfLayout';
import { formatDate } from './utils';

export async function buildSalarySlipPdf(
  slip: SalarySlip,
  company?: Company
): Promise<BuiltReimbursementPdf> {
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
  const contentWidth = pageWidth - margin * 2; // 182mm
  const topY = branding.topMarginMm;
  const bottomMargin = branding.bottomMarginMm + 4;
  const maxBodyY = pageHeight - branding.bottomMarginMm;

  const lh = createLetterheadController(
    doc,
    letterheadImg,
    company?.name || 'Salary / Remuneration Slip',
    margin
  );
  lh.ensureLetterhead();

  let y = topY;
  y = drawHeaderBanner(doc, {
    x: margin,
    y,
    width: contentWidth,
    title: 'SALARY / REMUNERATION SLIP',
    subtitle: `Slip No: ${slip.slip_number}  |  Pay Period: ${slip.pay_period}  |  Dated: ${formatDate(
      slip.pay_date
    )}`,
    pillLabel: 'NET PAYABLE',
    pillValue: formatPdfINR(slip.net_pay),
    bgRgb: [15, 23, 42],
    pillRgb: [2, 132, 199],
  });

  y += 4.5;

  y = drawInfoCard(doc, {
    x: margin,
    y,
    width: contentWidth,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
    rows: [
      {
        left: { text: `Employee: ${slip.employee_name}`, bold: true, fontSize: 8.1 },
        right: {
          text: `Company: ${company?.name || 'Ulpala Solution Pvt Ltd'}`,
          bold: true,
          fontSize: 8.1,
        },
      },
      {
        left: { text: `Employee Code: ${slip.employee_code || '-'}`, fontSize: 7.7 },
        right: { text: `Designation: ${slip.designation || 'Team Member'}`, fontSize: 7.7 },
      },
      {
        left: { text: `Worked Days: ${slip.working_days ?? 26}`, fontSize: 7.7 },
        right: {
          text: `Payment Mode: ${slip.payment_method || 'Bank Transfer'}`,
          fontSize: 7.7,
        },
      },
      {
        full: { text: `Bank / UPI Ref (UTR): ${slip.payment_reference || '-'}`, fontSize: 7.6 },
      },
    ],
  });

  y += 5;

  autoTable(doc, {
    startY: y,
    tableWidth: contentWidth,
    margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
    // Ensures letterhead sits underneath even if a table somehow wraps
    willDrawPage: () => lh.ensureLetterhead(),
    rowPageBreak: 'avoid',
    styles: { overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 2.8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    head: [['Component', 'Type', 'Amount (INR)']],
    body: [
      ['Basic Pay / Base Remuneration', 'Earnings', formatPdfINR(slip.basic_pay)],
      ['Allowances / Conveyance / Bonus', 'Earnings', formatPdfINR(slip.allowances)],
      ['Less: Advances / TDS / Deductions', 'Deduction', `- ${formatPdfINR(slip.deductions)}`],
      [
        { content: 'NET PAY PAID', styles: { fontStyle: 'bold' } },
        { content: 'Total', styles: { fontStyle: 'bold' } },
        { content: formatPdfINR(slip.net_pay), styles: { fontStyle: 'bold', halign: 'right', textColor: [2, 132, 199] } },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 112 },
      1: { cellWidth: 30 },
      2: { cellWidth: 40, halign: 'right', fontStyle: 'bold' },
    },
  });

  const endY = ((doc as any).lastAutoTable?.finalY || y + 40) + 7;

  drawLegalAndSignatureRow(doc, {
    x: margin,
    y: endY,
    contentWidth,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
    legalTitle: 'CONFIDENTIALITY, STATUTORY NOTICE & TERMS',
    legalParagraphs: [
      `1. Electronically issued remuneration statement (${slip.slip_number}) under Sections 3A & 5 of the Information Technology Act, 2000 for ${
        company?.name || 'the Company'
      } payroll records.`,
      `2. Income tax / TDS liability, where applicable under the Income Tax Act, 1961, is governed by statutory declarations submitted to Accounts / CA.`,
      `3. Any discrepancy must be raised with HR/Admin within 7 days of ${formatDate(slip.pay_date)}.${
        slip.notes ? ` Remarks: ${slip.notes}` : ''
      }`,
    ],
    signature: {
      companyName: company?.name || 'Ulpala Solution Pvt Ltd',
      useDualSigs: Boolean(branding.useAbcStyle && sigAmanImg && sigAnishaImg),
      sigAmanImg,
      sigAnishaImg,
      dualLeftLabel: 'Aman Yadav',
      dualLeftSub: 'Director',
      dualRightLabel: 'Anisha S. Ranjith',
      dualRightSub: 'Director',
      singleSignerName: 'Aman Yadav',
      singleSignerTitle: 'Authorised Signatory / Director',
      metaLine: `Date: ${formatDate(slip.pay_date)} | Issued by: ${slip.created_by_name || 'HR'}`,
      authSealLine: `Digital Auth Seal • ${slip.slip_number}`,
    },
  });

  const safeName = slip.slip_number.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `${safeName}_${slip.employee_name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.includes(',') ? dataUri.split(',').pop() || '' : dataUri;
  const blob = doc.output('blob');
  return { fileName, blob, base64 };
}

export async function generateSalarySlipPdf(slip: SalarySlip, company?: Company) {
  const built = await buildSalarySlipPdf(slip, company);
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
