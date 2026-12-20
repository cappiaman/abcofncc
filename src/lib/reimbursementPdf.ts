// ==============================================================================
// CA-READY REIMBURSEMENT PDF GENERATOR
// Official Company Letterhead (Ulpala Solutions / ABC India NCC), Logo,
// Director Signature(s):
// - Page 1: Executive Settlement Summary (Period From-To, Payment Types,
//           Category Summary, Payout Slip Proof & Director Signature)
// - Page 2+: Detailed Itemized Schedule + ALL Attached Receipt Screenshots & Proofs
// ==============================================================================

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Company, Expense, ReceiptAttachment, Reimbursement } from '../types';
import { fetchDriveImagesBase64, getReceiptImageUrl, supabase } from './supabase';
import { formatDate } from './utils';

export function getExpenseAttachments(expense: Expense): ReceiptAttachment[] {
  if (Array.isArray(expense.receipt_attachments) && expense.receipt_attachments.length > 0) {
    return expense.receipt_attachments;
  }
  if (expense.receipt_image_path || expense.drive_file_url || expense.drive_file_id) {
    return [
      {
        path: expense.receipt_image_path,
        drive_file_id: expense.drive_file_id,
        drive_file_url: expense.drive_file_url,
        name: expense.receipt_code,
      },
    ];
  }
  return [];
}

export function formatPdfINR(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  return `Rs. ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function normalizeDataUrlToJpeg(
  srcUrl: string,
  maxDim = 1300
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let w = img.naturalWidth || 800;
        let h = img.naturalHeight || 800;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve({ dataUrl, width: w, height: h });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = srcUrl;
  });
}

export async function fetchUrlAsJpeg(
  url: string,
  maxDim = 1300
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!url) return null;
  if (url.startsWith('data:')) {
    return normalizeDataUrlToJpeg(url, maxDim);
  }
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const readerDataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!readerDataUrl) return null;
    return normalizeDataUrlToJpeg(readerDataUrl, maxDim);
  } catch {
    return null;
  }
}

export interface CompanyBranding {
  letterheadUrl: string;
  logoUrl: string;
  sigAmanUrl: string;
  sigAnishaUrl: string;
  topMarginMm: number;
  bottomMarginMm: number;
  useAbcStyle: boolean;
}

export function resolveCompanyBranding(company?: Company): CompanyBranding {
  const name = (company?.name || '').toLowerCase();
  const code = (company?.code || '').toUpperCase();
  const isAbc = name.includes('abc') || code === 'ABC';

  if (isAbc) {
    return {
      letterheadUrl: '/branding/abc-letterhead-blank.png',
      logoUrl: '/branding/abc-logo.png',
      sigAmanUrl: '/branding/sig-aman.png',
      sigAnishaUrl: '/branding/sig-anisha.png',
      topMarginMm: 43,
      bottomMarginMm: 48,
      useAbcStyle: true,
    };
  }

  return {
    letterheadUrl: '/branding/ulpala-letterhead.png',
    logoUrl: '/branding/ulpala-logo.png',
    sigAmanUrl: '/branding/sig-aman.png',
    sigAnishaUrl: '/branding/sig-anisha.png',
    topMarginMm: 38,
    bottomMarginMm: 53,
    useAbcStyle: false,
  };
}

export interface GenerateReimbursementPdfOptions {
  reimbursement: Reimbursement;
  expenses: Expense[];
  company?: Company;
  slipLocalPreviewUrl?: string;
}

export interface BuiltReimbursementPdf {
  fileName: string;
  blob: Blob;
  base64: string;
}

export function getDigitalSignatureEmailFooter(params: {
  signerName: string;
  companyName: string;
  documentRef: string;
  issueDate: string;
}): string {
  const istNow = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  return [
    '----------------------------------------------------------------------',
    'DIGITALLY SIGNED & AUTHORISED ELECTRONIC VOUCHER (IT ACT, 2000 u/s 3A/5)',
    `Authorised Signatory : ${params.signerName} (${params.companyName})`,
    `Document Reference   : ${params.documentRef}`,
    `Issue / Settlement   : ${params.issueDate} | Auth Timestamp: ${istNow} IST`,
    '----------------------------------------------------------------------',
    `STATUTORY UNDERTAKING & TERMS: All expenses attached were incurred wholly and exclusively for official business of ${params.companyName} (Sec. 37(1), Income Tax Act, 1961), verified against original receipts, and settled without duplication. Electronic records are preserved for MCA & tax audit compliance. Confidential: intended solely for the addressee / Chartered Accountant.`,
  ].join('\n');
}

export async function buildReimbursementPdf({
  reimbursement: initialReimbursement,
  expenses: initialExpenses,
  company,
  slipLocalPreviewUrl,
}: GenerateReimbursementPdfOptions): Promise<BuiltReimbursementPdf> {
  // 0. Refresh records from Supabase so drive_file_id / drive_file_url are up-to-date
  let reimbursement = initialReimbursement;
  let expenses = initialExpenses;
  try {
    const expIds = Array.from(
      new Set([
        ...(initialReimbursement.expense_ids || []),
        ...initialExpenses.map((e) => e.id),
      ].filter(Boolean))
    );
    const [freshRmbRes, freshExpRes] = await Promise.all([
      supabase.from('reimbursements').select('*').eq('id', initialReimbursement.id).single(),
      expIds.length > 0
        ? supabase.from('expenses').select('*').in('id', expIds)
        : Promise.resolve({ data: null }),
    ]);
    if (freshRmbRes.data) {
      reimbursement = freshRmbRes.data as Reimbursement;
    }
    if (freshExpRes.data && freshExpRes.data.length > 0) {
      const orderMap = new Map(initialExpenses.map((e, i) => [e.id, i]));
      expenses = ([...freshExpRes.data] as Expense[]).sort(
        (a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999)
      );
    }
  } catch (err) {
    console.warn('Could not refresh records before PDF export, using cached:', err);
  }

  // 1. Fetch official branding assets + Drive receipt images in parallel
  const branding = resolveCompanyBranding(company);
  const driveIds = new Set<string>();
  if (reimbursement.payment_slip_drive_id) {
    driveIds.add(reimbursement.payment_slip_drive_id);
  }
  for (const exp of expenses) {
    for (const att of getExpenseAttachments(exp)) {
      if (att.drive_file_id) driveIds.add(att.drive_file_id);
    }
  }

  const [driveBase64Map, letterheadImg, sigAmanImg, sigAnishaImg] = await Promise.all([
    driveIds.size > 0
      ? fetchDriveImagesBase64(Array.from(driveIds))
      : Promise.resolve({} as Record<string, string>),
    fetchUrlAsJpeg(branding.letterheadUrl, 1600),
    fetchUrlAsJpeg(branding.sigAmanUrl, 600),
    branding.useAbcStyle ? fetchUrlAsJpeg(branding.sigAnishaUrl, 600) : Promise.resolve(null),
  ]);

  let slipImage = slipLocalPreviewUrl ? await fetchUrlAsJpeg(slipLocalPreviewUrl) : null;
  if (!slipImage && reimbursement.payment_slip_path) {
    slipImage = await fetchUrlAsJpeg(getReceiptImageUrl(reimbursement.payment_slip_path));
  }
  if (
    !slipImage &&
    reimbursement.payment_slip_drive_id &&
    driveBase64Map[reimbursement.payment_slip_drive_id]
  ) {
    slipImage = await normalizeDataUrlToJpeg(driveBase64Map[reimbursement.payment_slip_drive_id]);
  }

  // Compute summary metadata: Period From -> To, Payment Types breakdown, Category breakdown
  const sortedDates = expenses
    .map((e) => e.expense_date)
    .filter(Boolean)
    .sort();
  const periodFrom = sortedDates[0] || reimbursement.payment_date;
  const periodTo = sortedDates[sortedDates.length - 1] || reimbursement.payment_date;
  const periodLabel =
    periodFrom === periodTo
      ? formatDate(periodFrom)
      : `${formatDate(periodFrom)} to ${formatDate(periodTo)}`;

  const allocMap = new Map(
    (reimbursement.allocations || []).map((a) => [a.expense_id, a])
  );

  const paymentTypeTotals: Record<string, { amount: number; count: number }> = {};
  const categoryTotals: Record<string, { amount: number; count: number }> = {};
  for (const exp of expenses) {
    const alloc = allocMap.get(exp.id);
    const amt = alloc ? alloc.allocated_amount : Number(exp.amount);
    const pt = exp.payment_type || 'Other';
    const cat = exp.category || 'General';
    paymentTypeTotals[pt] = {
      amount: (paymentTypeTotals[pt]?.amount || 0) + amt,
      count: (paymentTypeTotals[pt]?.count || 0) + 1,
    };
    categoryTotals[cat] = {
      amount: (categoryTotals[cat]?.amount || 0) + amt,
      count: (categoryTotals[cat]?.count || 0) + 1,
    };
  }

  // 2. Build PDF Document (A4 Portrait)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const topY = branding.topMarginMm;
  const maxBodyY = pageHeight - branding.bottomMarginMm;

  const paintLetterheadOnCurrentPage = () => {
    if (letterheadImg) {
      doc.addImage(letterheadImg.dataUrl, 'JPEG', 0, 0, pageWidth, pageHeight);
    } else {
      doc.setFillColor(10, 10, 10);
      doc.rect(0, 0, pageWidth, 26, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(company?.name || 'ExpenseTracker Voucher', margin, 16);
    }
  };

  // ============================================================================
  // PAGE 1: EXECUTIVE SUMMARY (Period, Types of Payment, Payout Slip, Signature)
  // ============================================================================
  paintLetterheadOnCurrentPage();

  let cursorY = topY;
  const isRevoked = reimbursement.status === 'cancelled';
  if (isRevoked) {
    doc.setFillColor(159, 18, 57);
  } else {
    doc.setFillColor(15, 23, 42);
  }
  doc.roundedRect(margin, cursorY, contentWidth, 17, 2, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(
    isRevoked ? 'REIMBURSEMENT VOUCHER [REVOKED / CANCELLED]' : 'REIMBURSEMENT SETTLEMENT SUMMARY',
    margin + 4,
    cursorY + 6.8
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.1);
  doc.setTextColor(isRevoked ? 254 : 186, isRevoked ? 205 : 230, isRevoked ? 211 : 253);
  doc.text(
    `Voucher: ${reimbursement.voucher_code}${
      reimbursement.doc_number ? `   |   Doc No: ${reimbursement.doc_number}` : ''
    }   |   Period: ${periodLabel}   |   Dated: ${formatDate(reimbursement.payment_date)}`,
    margin + 4,
    cursorY + 12.8
  );

  // Right Total Pill
  doc.setFillColor(isRevoked ? 225 : 2, isRevoked ? 29 : 132, isRevoked ? 72 : 199);
  doc.roundedRect(pageWidth - margin - 46, cursorY + 2.2, 43, 12.5, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(224, 242, 254);
  doc.text(isRevoked ? 'REVOKED AMOUNT' : 'TOTAL SETTLED', pageWidth - margin - 24.5, cursorY + 6.2, {
    align: 'center',
  });
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(formatPdfINR(reimbursement.total_amount), pageWidth - margin - 24.5, cursorY + 12, {
    align: 'center',
  });

  cursorY += 21;

  // Settlement Details Box
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, cursorY, contentWidth, 31, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  const col1X = margin + 4;
  const col2X = margin + contentWidth / 2 + 2;

  doc.text(`Paid To: ${reimbursement.recipient_name} (${reimbursement.recipient_role_label})`, col1X, cursorY + 6.5);
  doc.text(`Approved & Settled By: ${reimbursement.approved_by_name}`, col2X, cursorY + 6.5);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Expense Period: ${periodLabel}`, col1X, cursorY + 12.5);
  doc.text(`Payout Date: ${formatDate(reimbursement.payment_date)}`, col2X, cursorY + 12.5);

  doc.text(`Payout Method: ${reimbursement.payment_method} (${reimbursement.paid_from})`, col1X, cursorY + 18.5);
  doc.text(`Payout UTR / Ref: ${reimbursement.payment_reference || 'N/A'}`, col2X, cursorY + 18.5);

  doc.text(`Approved Transactions Included: ${expenses.length}`, col1X, cursorY + 24.5);
  doc.text(
    reimbursement.recipient_email ? `Recipient Email: ${reimbursement.recipient_email}` : '',
    col2X,
    cursorY + 24.5
  );
  if (reimbursement.notes) {
    doc.text(`Notes: ${reimbursement.notes.slice(0, 95)}`, col1X, cursorY + 29.2);
  }

  cursorY += 36;

  // Summary Breakdown Tables Side by Side: Types of Payment + Categories
  const halfTableW = (contentWidth - 6) / 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Summary by Type of Payment', margin, cursorY);
  doc.text('Summary by Expense Category', margin + halfTableW + 6, cursorY);
  cursorY += 2.5;

  const ptRows = Object.entries(paymentTypeTotals)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([pt, v]) => [pt, String(v.count), formatPdfINR(v.amount)]);

  const catRows = Object.entries(categoryTotals)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([cat, v]) => [cat, String(v.count), formatPdfINR(v.amount)]);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: pageWidth - margin - halfTableW },
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.4, cellPadding: 1.8 },
    bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 1.6 },
    head: [['Payment Type', 'Txns', 'Total']],
    body: ptRows.length > 0 ? ptRows : [['-', '0', formatPdfINR(0)]],
  });
  const leftSummaryEndY = (doc as any).lastAutoTable?.finalY || cursorY + 22;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin + halfTableW + 6, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.4, cellPadding: 1.8 },
    bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 1.6 },
    head: [['Category', 'Txns', 'Total']],
    body: catRows.length > 0 ? catRows : [['-', '0', formatPdfINR(0)]],
  });
  const rightSummaryEndY = (doc as any).lastAutoTable?.finalY || cursorY + 22;

  cursorY = Math.max(leftSummaryEndY, rightSummaryEndY) + 8;

  // Payout Slip & Director Signatory Section on Page 1
  if (cursorY + 62 > maxBodyY) {
    doc.addPage();
    paintLetterheadOnCurrentPage();
    cursorY = topY;
  }

  const leftBoxW = contentWidth * 0.56;
  const rightBoxW = contentWidth * 0.40;
  const rightBoxX = margin + leftBoxW + contentWidth * 0.04;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text('Company Payout Payment Slip Proof', margin, cursorY);

  const boxHeight = Math.min(58, maxBodyY - cursorY - 10);
  if (slipImage) {
    const availW = leftBoxW - 2;
    const availH = boxHeight - 6;
    const scale = Math.min(availW / slipImage.width, availH / slipImage.height);
    const drawW = slipImage.width * scale;
    const drawH = slipImage.height * scale;
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, cursorY + 3, drawW + 2, drawH + 2);
    doc.addImage(slipImage.dataUrl, 'JPEG', margin + 1, cursorY + 4, drawW, drawH);
    if (reimbursement.payment_slip_drive_url) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(2, 132, 199);
      doc.textWithLink('Open Payout Slip in Google Drive', margin, cursorY + drawH + 9, {
        url: reimbursement.payment_slip_drive_url,
      });
    }
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Payout slip archived in Drive.', margin, cursorY + 8);
  }

  // Right: Director Signature Block
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(rightBoxX, cursorY + 3, rightBoxW, 56, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `For ${(company?.name || 'Ulpala Solution Pvt Ltd').toUpperCase()}`,
    rightBoxX + rightBoxW / 2,
    cursorY + 9,
    { align: 'center' }
  );

  if (branding.useAbcStyle && sigAnishaImg && sigAmanImg) {
    const halfW = (rightBoxW - 6) / 2;
    const drawSig = (imgData: { dataUrl: string; width: number; height: number }, bx: number) => {
      const sc = Math.min(halfW / imgData.width, 16 / imgData.height);
      const dw = imgData.width * sc;
      const dh = imgData.height * sc;
      doc.addImage(imgData.dataUrl, 'JPEG', bx + (halfW - dw) / 2, cursorY + 18 + (16 - dh) / 2, dw, dh);
    };
    drawSig(sigAmanImg, rightBoxX + 2);
    drawSig(sigAnishaImg, rightBoxX + 4 + halfW);

    doc.setFontSize(6.8);
    doc.text('Aman Yadav', rightBoxX + 2 + halfW / 2, cursorY + 41, { align: 'center' });
    doc.text('Director', rightBoxX + 2 + halfW / 2, cursorY + 45, { align: 'center' });
    doc.text('Anisha S. Ranjith', rightBoxX + 4 + halfW + halfW / 2, cursorY + 41, { align: 'center' });
    doc.text('Director', rightBoxX + 4 + halfW + halfW / 2, cursorY + 45, { align: 'center' });
  } else if (sigAmanImg) {
    const availW = rightBoxW - 14;
    const sc = Math.min(availW / sigAmanImg.width, 20 / sigAmanImg.height);
    const dw = sigAmanImg.width * sc;
    const dh = sigAmanImg.height * sc;
    doc.addImage(
      sigAmanImg.dataUrl,
      'JPEG',
      rightBoxX + (rightBoxW - dw) / 2,
      cursorY + 16 + (20 - dh) / 2,
      dw,
      dh
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Aman Yadav', rightBoxX + rightBoxW / 2, cursorY + 43, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Authorised Signatory / Director', rightBoxX + rightBoxW / 2, cursorY + 47.5, {
      align: 'center',
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Verified by: ${reimbursement.approved_by_name}  |  Date: ${formatDate(
      reimbursement.payment_date
    )}`,
    rightBoxX + rightBoxW / 2,
    cursorY + 53,
    { align: 'center' }
  );
  doc.setFontSize(6);
  doc.setTextColor(2, 132, 199);
  doc.text(
    `Digital Auth ID: ${reimbursement.id.slice(0, 12).toUpperCase()} (IT Act 2000)`,
    rightBoxX + rightBoxW / 2,
    cursorY + 57,
    { align: 'center' }
  );

  // Legal Declaration, Tax Undertaking & Terms & Conditions Box on Page 1
  const legalBoxY = Math.min(cursorY + 62, maxBodyY - 46);
  const legalBoxH = Math.max(32, maxBodyY - legalBoxY - 3);
  if (legalBoxH >= 28) {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, legalBoxY, contentWidth, legalBoxH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(15, 23, 42);
    doc.text(
      'DECLARATION, STATUTORY COMPLIANCE (INDIA) & TERMS & CONDITIONS',
      margin + 3.5,
      legalBoxY + 5
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(71, 85, 105);
    const legalParagraphs = [
      `1. Business Purpose (Sec. 37(1), Income Tax Act, 1961): I/We hereby certify that every expenditure included in Voucher ${reimbursement.voucher_code} (Dated: ${formatDate(
        reimbursement.payment_date
      )}) was incurred wholly and exclusively for official business operations of ${
        company?.name || 'the Company'
      } and no duplicate claim has been submitted.`,
      `2. Verification, Cash Compliance (Sec. 40A(3)) & Digital Signature: All supporting bills/UPI proofs are digitally archived in Company Google Drive. Electronically authorised by ${
        reimbursement.approved_by_name
      } on ${formatDate(
        reimbursement.payment_date
      )} under Sections 3A & 5 of the Information Technology Act, 2000 (Ref: ${reimbursement.id
        .slice(0, 12)
        .toUpperCase()}).`,
      `3. Terms & Conditions: Settlement by ${reimbursement.payment_method}${
        reimbursement.payment_reference ? ` (UTR/Ref: ${reimbursement.payment_reference})` : ''
      } is subject to statutory & Chartered Accountant audit. Any disallowed/revoked claim remains recoverable or adjustable by the Company. Jurisdiction: New Delhi.`,
      ...(isRevoked
        ? [
            `4. REVOCATION NOTICE: This voucher was REVOKED by ${
              reimbursement.revoked_by_name || 'Admin'
            } (${
              reimbursement.revoke_reason || 'Reversal'
            }) and stands VOID for reimbursement or tax deduction.`,
          ]
        : []),
    ];
    let ly = legalBoxY + 9.5;
    for (const para of legalParagraphs) {
      const wrapped = doc.splitTextToSize(para, contentWidth - 7);
      if (ly + wrapped.length * 3.1 <= legalBoxY + legalBoxH - 2) {
        doc.text(wrapped, margin + 3.5, ly);
        ly += wrapped.length * 3.1 + 1.2;
      }
    }
  }

  // ============================================================================
  // PAGE 2+: DETAILED TRANSACTION SCHEDULE & ALL ATTACHED RECEIPT PROOFS
  // ============================================================================
  doc.addPage();
  paintLetterheadOnCurrentPage();

  let detailY = topY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Detailed Schedule of Settled Transactions (${expenses.length} items)`,
    margin,
    detailY
  );
  detailY += 3;

  autoTable(doc, {
    startY: detailY,
    margin: { top: topY, bottom: branding.bottomMarginMm + 4, left: margin, right: margin },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        paintLetterheadOnCurrentPage();
      }
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    bodyStyles: {
      fontSize: 7.1,
      textColor: [30, 41, 59],
      cellPadding: 1.9,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    head: [['#', 'Receipt Code', 'Date', 'Type / Category', 'Merchant & Description', 'Ref / UTR', 'Status', 'Paid Amount']],
    body: [
      ...expenses.map((exp, idx) => {
        const alloc = allocMap.get(exp.id);
        const paidForThis = alloc ? alloc.allocated_amount : Number(exp.amount);
        const statusStr =
          alloc && alloc.status === 'partial'
            ? `Partial\n(${formatPdfINR(exp.amount)})`
            : 'Settled';
        const catStr = `${exp.payment_type}\n${exp.category}${
          exp.sub_category ? ` (${exp.sub_category})` : ''
        }`;
        const descStr = exp.merchant_or_payee
          ? `${exp.merchant_or_payee} — ${exp.description}`
          : exp.description;
        return [
          String(idx + 1),
          exp.receipt_code,
          formatDate(exp.expense_date),
          catStr,
          descStr.slice(0, 80),
          exp.payment_id || '-',
          statusStr,
          formatPdfINR(paidForThis),
        ];
      }),
      [
        '',
        '',
        '',
        '',
        { content: `TOTAL SETTLED (${expenses.length} transactions)`, styles: { fontStyle: 'bold', halign: 'right' } },
        '',
        '',
        { content: formatPdfINR(reimbursement.total_amount), styles: { fontStyle: 'bold', textColor: [2, 132, 199] } },
      ],
    ],
  });

  // All Attached Receipt Screenshots Appendix
  interface PdfProofItem {
    expense: Expense;
    index: number;
    totalForExpense: number;
    attachment: ReceiptAttachment;
    imgData: { dataUrl: string; width: number; height: number } | null;
  }

  const proofItems: PdfProofItem[] = [];
  for (const exp of expenses) {
    const atts = getExpenseAttachments(exp);
    for (let i = 0; i < atts.length; i++) {
      const att = atts[i];
      let loaded: { dataUrl: string; width: number; height: number } | null = null;
      if (att.drive_file_id && driveBase64Map[att.drive_file_id]) {
        loaded = await normalizeDataUrlToJpeg(driveBase64Map[att.drive_file_id]);
      }
      if (!loaded && att.path) {
        loaded = await fetchUrlAsJpeg(getReceiptImageUrl(att.path));
      }
      proofItems.push({
        expense: exp,
        index: i + 1,
        totalForExpense: atts.length,
        attachment: att,
        imgData: loaded,
      });
    }
  }

  if (proofItems.length > 0) {
    doc.addPage();
    paintLetterheadOnCurrentPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Attached Receipt Screenshots & Proofs (${proofItems.length} total photos)`,
      margin,
      topY + 2
    );

    const colWidth = (contentWidth - 6) / 2;
    const usableH = maxBodyY - (topY + 10);
    const cardHeight = Math.min(92, (usableH - 8) / 2);
    const headerOffset = topY + 8;

    for (let i = 0; i < proofItems.length; i++) {
      const item = proofItems[i];
      const posOnPage = i % 4;
      if (i > 0 && posOnPage === 0) {
        doc.addPage();
        paintLetterheadOnCurrentPage();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `${reimbursement.voucher_code} — Transaction Proofs (cont.)`,
          margin,
          topY + 2
        );
      }

      const col = posOnPage % 2;
      const row = Math.floor(posOnPage / 2);
      const x = margin + col * (colWidth + 6);
      const y = headerOffset + row * (cardHeight + 6);

      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(x, y, colWidth, cardHeight, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      const photoTag =
        item.totalForExpense > 1 ? ` (Photo ${item.index}/${item.totalForExpense})` : '';
      doc.text(`${item.expense.receipt_code}${photoTag}`, x + 3, y + 5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.9);
      doc.setTextColor(71, 85, 105);
      const subline = `${formatDate(item.expense.expense_date)} | ${item.expense.payment_type} | ${formatPdfINR(
        item.expense.amount
      )} | ${(item.expense.merchant_or_payee || item.expense.description).slice(0, 22)}`;
      doc.text(subline, x + 3, y + 9.5);

      const imgBoxX = x + 3;
      const imgBoxY = y + 12;
      const imgBoxW = colWidth - 6;
      const imgBoxH = cardHeight - 19;

      if (item.imgData) {
        const scale = Math.min(imgBoxW / item.imgData.width, imgBoxH / item.imgData.height);
        const drawW = item.imgData.width * scale;
        const drawH = item.imgData.height * scale;
        const offsetX = imgBoxX + (imgBoxW - drawW) / 2;
        const offsetY = imgBoxY + (imgBoxH - drawH) / 2;
        doc.addImage(item.imgData.dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);
      } else {
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Open link below to view in Google Drive', x + colWidth / 2, y + cardHeight / 2, {
          align: 'center',
        });
      }

      const driveUrl = item.attachment.drive_file_url || item.expense.drive_file_url;
      if (driveUrl) {
        doc.setFontSize(6.8);
        doc.setTextColor(2, 132, 199);
        doc.textWithLink('Open Original in Google Drive', x + 3, y + cardHeight - 2.5, {
          url: driveUrl,
        });
      }
    }
  }

  const safeName = reimbursement.recipient_name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `${reimbursement.voucher_code}_${safeName}.pdf`;
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.includes(',') ? dataUri.split(',').pop() || '' : dataUri;
  const blob = doc.output('blob');
  return { fileName, blob, base64 };
}

export async function generateReimbursementPdf(
  options: GenerateReimbursementPdfOptions
): Promise<BuiltReimbursementPdf> {
  const built = await buildReimbursementPdf(options);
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
