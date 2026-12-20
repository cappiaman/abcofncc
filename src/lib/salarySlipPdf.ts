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
  const contentWidth = pageWidth - margin * 2;
  const topY = branding.topMarginMm;

  if (letterheadImg) {
    doc.addImage(letterheadImg.dataUrl, 'JPEG', 0, 0, pageWidth, pageHeight);
  } else {
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 24, 'F');
  }

  let y = topY;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, contentWidth, 18, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('SALARY / REMUNERATION SLIP', margin + 4, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(186, 230, 253);
  doc.text(
    `Slip No: ${slip.slip_number}   |   Pay Period: ${slip.pay_period}   |   Dated: ${formatDate(
      slip.pay_date
    )}`,
    margin + 4,
    y + 13.5
  );

  doc.setFillColor(2, 132, 199);
  doc.roundedRect(pageWidth - margin - 44, y + 2.5, 41, 13, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.setTextColor(224, 242, 254);
  doc.text('NET PAYABLE', pageWidth - margin - 23.5, y + 6.5, { align: 'center' });
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text(formatPdfINR(slip.net_pay), pageWidth - margin - 23.5, y + 12.5, { align: 'center' });

  y += 23;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentWidth, 28, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(`Employee: ${slip.employee_name}`, margin + 4, y + 6.5);
  doc.text(`Company: ${company?.name || 'Ulpala Solution Pvt Ltd'}`, pageWidth - margin - 4, y + 6.5, {
    align: 'right',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Employee Code: ${slip.employee_code || '-'}   |   Designation: ${slip.designation || 'Team Member'}`,
    margin + 4,
    y + 13
  );
  doc.text(
    `Worked Days: ${slip.working_days ?? 26}   |   Payment Mode: ${slip.payment_method || 'Bank Transfer'}`,
    margin + 4,
    y + 19
  );
  doc.text(`Bank / UPI Ref (UTR): ${slip.payment_reference || '-'}`, margin + 4, y + 25);

  y += 33;
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 2.8 },
    head: [['Component', 'Type', 'Amount (INR)']],
    body: [
      ['Basic Pay / Base Remuneration', 'Earnings', formatPdfINR(slip.basic_pay)],
      ['Allowances / Conveyance / Bonus', 'Earnings', formatPdfINR(slip.allowances)],
      ['Less: Advances / TDS / Deductions', 'Deduction', `- ${formatPdfINR(slip.deductions)}`],
      [
        'NET PAY PAID',
        'Total',
        formatPdfINR(slip.net_pay),
      ],
    ],
    columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
  });

  const endY = ((doc as any).lastAutoTable?.finalY || y + 40) + 8;

  // Left: Legal terms | Right: Signature + Date
  const leftW = contentWidth * 0.56;
  const rightW = contentWidth * 0.41;
  const rightX = margin + leftW + contentWidth * 0.03;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, endY, leftW, 54, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('CONFIDENTIALITY, STATUTORY NOTICE & TERMS', margin + 3, endY + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  const terms = [
    `1. Electronically issued remuneration statement (${slip.slip_number}) under Sections 3A & 5 of the Information Technology Act, 2000 for ${
      company?.name || 'the Company'
    } payroll records.`,
    `2. Income tax / TDS liability, where applicable under the Income Tax Act, 1961, is governed by statutory declarations submitted to Accounts / CA.`,
    `3. Any discrepancy must be raised with HR/Admin within 7 days of ${formatDate(slip.pay_date)}.${
      slip.notes ? ` Remarks: ${slip.notes}` : ''
    }`,
  ];
  let ly = endY + 10.5;
  for (const t of terms) {
    const wrapped = doc.splitTextToSize(t, leftW - 6);
    doc.text(wrapped, margin + 3, ly);
    ly += wrapped.length * 3.2 + 1.5;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(rightX, endY, rightW, 54, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${(company?.name || 'Ulpala Solution Pvt Ltd').toUpperCase()}`, rightX + rightW / 2, endY + 6.5, {
    align: 'center',
  });

  if (branding.useAbcStyle && sigAmanImg && sigAnishaImg) {
    const hw = (rightW - 6) / 2;
    const sc1 = Math.min(hw / sigAmanImg.width, 15 / sigAmanImg.height);
    const sc2 = Math.min(hw / sigAnishaImg.width, 15 / sigAnishaImg.height);
    doc.addImage(sigAmanImg.dataUrl, 'JPEG', rightX + 2 + (hw - sigAmanImg.width * sc1) / 2, endY + 13, sigAmanImg.width * sc1, sigAmanImg.height * sc1);
    doc.addImage(sigAnishaImg.dataUrl, 'JPEG', rightX + 4 + hw + (hw - sigAnishaImg.width * sc2) / 2, endY + 13, sigAnishaImg.width * sc2, sigAnishaImg.height * sc2);
    doc.setFontSize(6.6);
    doc.text('Aman Yadav', rightX + 2 + hw / 2, endY + 37, { align: 'center' });
    doc.text('Anisha S. Ranjith', rightX + 4 + hw + hw / 2, endY + 37, { align: 'center' });
  } else if (sigAmanImg) {
    const sc = Math.min((rightW - 14) / sigAmanImg.width, 19 / sigAmanImg.height);
    doc.addImage(sigAmanImg.dataUrl, 'JPEG', rightX + (rightW - sigAmanImg.width * sc) / 2, endY + 11, sigAmanImg.width * sc, sigAmanImg.height * sc);
    doc.setFontSize(7.8);
    doc.text('Aman Yadav', rightX + rightW / 2, endY + 37, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text('Authorised Signatory / Director', rightX + rightW / 2, endY + 41.5, { align: 'center' });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${formatDate(slip.pay_date)} | Issued by: ${slip.created_by_name || 'HR'}`, rightX + rightW / 2, endY + 47.5, {
    align: 'center',
  });
  doc.setTextColor(2, 132, 199);
  doc.text(`Digital Auth Seal • ${slip.slip_number}`, rightX + rightW / 2, endY + 51.5, {
    align: 'center',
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
