// ==============================================================================
// CA-READY REIMBURSEMENT PDF GENERATOR
// Official Company Letterhead (Ulpala Solutions / ABC India NCC), Logo,
// Director Signature(s):
// - Page 1: Executive Settlement Summary (Period From-To, Payment Types,
//           Category Summary, Payout Slip Proof, Director Signature, & Legal T&C)
// - Page 2+: Detailed Itemized Schedule + ALL Attached Receipt Screenshots & Proofs
// ==============================================================================

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Company, Expense, ReceiptAttachment, Reimbursement } from '../types';
import { fetchDriveImagesBase64, getReceiptImageUrl, supabase } from './supabase';
import {
  createLetterheadController,
  drawHeaderBanner,
  drawInfoCard,
  drawLegalBox,
  drawSignatureBox,
  getPdfCurrentPage,
  measureSignatureBox,
  safePdfText,
} from './pdfLayout';
import { smartCropCanvas } from './smartCrop';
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

/**
 * Conservative smart auto-crop for tall phone payment screenshots (PhonePe /
 * Paytm / GPay / UPI) used ONLY inside generated PDFs — original files in
 * Google Drive stay 100% untouched for audit compliance.
 * Removes empty solid-color top/bottom/side margins (and tiny status-bar dead
 * space on tall 9:18+ screenshots) while preserving all payee, amount, date,
 * and UTR/Txn ID details.
 */
function smartCropReceiptCanvas(srcCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  if (sw < 120 || sh < 120) return srcCanvas;

  // Analyze on a fast downsampled grid
  const aw = Math.min(200, sw);
  const scale = aw / sw;
  const ah = Math.max(40, Math.round(sh * scale));

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = aw;
  sampleCanvas.height = ah;
  const sctx = sampleCanvas.getContext('2d');
  if (!sctx) return srcCanvas;
  sctx.drawImage(srcCanvas, 0, 0, aw, ah);

  let data: Uint8ClampedArray;
  try {
    data = sctx.getImageData(0, 0, aw, ah).data;
  } catch {
    return srcCanvas;
  }

  const pixelAt = (x: number, y: number): [number, number, number] => {
    const i = (y * aw + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  const colorDist = (a: [number, number, number], b: [number, number, number]) =>
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

  // Average background color along a horizontal band (sampling middle 60%)
  const sampleBandBg = (rowIdx: number): [number, number, number] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const xStart = Math.floor(aw * 0.15);
    const xEnd = Math.floor(aw * 0.85);
    for (let x = xStart; x < xEnd; x += 2) {
      const p = pixelAt(x, rowIdx);
      r += p[0];
      g += p[1];
      b += p[2];
      n++;
    }
    return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
  };

  const rowHasContent = (y: number, bg: [number, number, number], thresh = 42, ratio = 0.015) => {
    let diffCount = 0;
    for (let x = 0; x < aw; x++) {
      if (colorDist(pixelAt(x, y), bg) > thresh) {
        diffCount++;
      }
    }
    return diffCount / aw > ratio;
  };

  const colHasContent = (x: number, bg: [number, number, number], thresh = 42, ratio = 0.015) => {
    let diffCount = 0;
    for (let y = 0; y < ah; y++) {
      if (colorDist(pixelAt(x, y), bg) > thresh) {
        diffCount++;
      }
    }
    return diffCount / ah > ratio;
  };

  // 1. Trim solid blank bottom area (PhonePe/GPay/Paytm huge empty footer)
  const bottomBg = sampleBandBg(ah - 2);
  let bottomCut = ah;
  for (let y = ah - 1; y >= Math.floor(ah * 0.45); y--) {
    if (rowHasContent(y, bottomBg, 40, 0.012)) {
      bottomCut = Math.min(ah, y + Math.max(4, Math.round(ah * 0.025)));
      break;
    }
  }

  // 2. Trim top blank margin (gentle — never cut more than 6% on normal receipts)
  const isTallPhoneScreenshot = sh / sw >= 1.65;
  const topBg = sampleBandBg(1);
  let topCut = 0;
  const maxTopScan = isTallPhoneScreenshot ? Math.floor(ah * 0.14) : Math.floor(ah * 0.08);
  for (let y = 0; y < maxTopScan; y++) {
    if (rowHasContent(y, topBg, 42, 0.02)) {
      topCut = Math.max(0, y - Math.max(2, Math.round(ah * 0.012)));
      break;
    }
  }
  // Gently drop Android/iOS status bar strip on very tall phone screenshots
  if (isTallPhoneScreenshot && topCut < Math.floor(ah * 0.032)) {
    const statusStripEnd = Math.floor(ah * 0.035);
    const belowStatusBg = sampleBandBg(Math.min(ah - 1, statusStripEnd + 2));
    if (!rowHasContent(statusStripEnd, belowStatusBg, 45, 0.025)) {
      topCut = statusStripEnd;
    }
  }

  // 3. Trim solid blank side margins
  const leftBg = pixelAt(1, Math.floor(ah * 0.5));
  let leftCut = 0;
  for (let x = 0; x < Math.floor(aw * 0.2); x++) {
    if (colHasContent(x, leftBg, 42, 0.015)) {
      leftCut = Math.max(0, x - 3);
      break;
    }
  }
  const rightBg = pixelAt(aw - 2, Math.floor(ah * 0.5));
  let rightCut = aw;
  for (let x = aw - 1; x >= Math.floor(aw * 0.8); x--) {
    if (colHasContent(x, rightBg, 42, 0.015)) {
      rightCut = Math.min(aw, x + 3);
      break;
    }
  }

  // Safety checks: never over-crop
  const cropW = rightCut - leftCut;
  const cropH = bottomCut - topCut;
  if (cropW < aw * 0.6 || cropH < ah * 0.42) {
    return srcCanvas;
  }
  // Skip if barely anything would be trimmed (< 4% total area saved)
  if (cropW >= aw * 0.98 && cropH >= ah * 0.96) {
    return srcCanvas;
  }

  const sx = Math.floor(leftCut / scale);
  const sy = Math.floor(topCut / scale);
  const cw = Math.min(sw - sx, Math.ceil(cropW / scale));
  const ch = Math.min(sh - sy, Math.ceil(cropH / scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cw;
  outCanvas.height = ch;
  const octx = outCanvas.getContext('2d');
  if (!octx) return srcCanvas;
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, cw, ch);
  octx.drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
  return outCanvas;
}

async function normalizeDataUrlToJpeg(
  srcUrl: string,
  maxDim = 1300,
  autoCrop = false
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
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = w;
        rawCanvas.height = h;
        const ctx = rawCanvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const finalCanvas = autoCrop ? smartCropCanvas(rawCanvas) : rawCanvas;
        const dataUrl = finalCanvas.toDataURL('image/jpeg', 0.88);
        resolve({ dataUrl, width: finalCanvas.width, height: finalCanvas.height });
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
      new Set(
        [...(initialReimbursement.expense_ids || []), ...initialExpenses.map((e) => e.id)].filter(
          Boolean
        )
      )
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

  const allocMap = new Map((reimbursement.allocations || []).map((a) => [a.expense_id, a]));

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
  const contentWidth = pageWidth - margin * 2; // 182mm
  const topY = branding.topMarginMm;
  const bottomMargin = branding.bottomMarginMm + 4;
  const maxBodyY = pageHeight - branding.bottomMarginMm;

  const lh = createLetterheadController(
    doc,
    letterheadImg,
    company?.name || 'ExpenseTracker Voucher',
    margin
  );

  // ============================================================================
  // PAGE 1: EXECUTIVE SUMMARY (Period, Types of Payment, Payout Slip, Signature)
  // ============================================================================
  lh.ensureLetterhead();

  let cursorY = topY;
  const isRevoked = reimbursement.status === 'cancelled';

  const subtitleParts = [
    `Voucher: ${reimbursement.voucher_code}`,
    reimbursement.doc_number ? `Doc No: ${reimbursement.doc_number}` : '',
    `Period: ${periodLabel}`,
    `Dated: ${formatDate(reimbursement.payment_date)}`,
  ].filter(Boolean);

  cursorY = drawHeaderBanner(doc, {
    x: margin,
    y: cursorY,
    width: contentWidth,
    title: isRevoked
      ? 'REIMBURSEMENT VOUCHER [REVOKED / CANCELLED]'
      : 'REIMBURSEMENT SETTLEMENT SUMMARY',
    subtitle: subtitleParts.join('  |  '),
    pillLabel: isRevoked ? 'REVOKED AMOUNT' : 'TOTAL SETTLED',
    pillValue: formatPdfINR(reimbursement.total_amount),
    bgRgb: isRevoked ? [159, 18, 57] : [15, 23, 42],
    pillRgb: isRevoked ? [225, 29, 72] : [2, 132, 199],
    subtitleRgb: isRevoked ? [254, 205, 211] : [186, 230, 253],
  });

  cursorY += 4;

  // Settlement Details Box (auto-wrapped, dynamic height)
  cursorY = drawInfoCard(doc, {
    x: margin,
    y: cursorY,
    width: contentWidth,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
    rows: [
      {
        left: {
          text: `Paid To: ${reimbursement.recipient_name} (${reimbursement.recipient_role_label})`,
          bold: true,
          fontSize: 8.1,
        },
        right: {
          text: `Approved & Settled By: ${reimbursement.approved_by_name}`,
          bold: true,
          fontSize: 8.1,
        },
      },
      {
        left: { text: `Expense Period: ${periodLabel}`, fontSize: 7.7 },
        right: { text: `Payout Date: ${formatDate(reimbursement.payment_date)}`, fontSize: 7.7 },
      },
      {
        left: {
          text: `Payout Method: ${reimbursement.payment_method} (${reimbursement.paid_from})`,
          fontSize: 7.7,
        },
        right: {
          text: `Payout UTR / Ref: ${reimbursement.payment_reference || 'N/A'}`,
          fontSize: 7.7,
        },
      },
      {
        left: { text: `Approved Transactions Included: ${expenses.length}`, fontSize: 7.7 },
        right: reimbursement.recipient_email
          ? { text: `Recipient Email: ${reimbursement.recipient_email}`, fontSize: 7.7 }
          : undefined,
      },
      ...(reimbursement.notes
        ? [{ full: { text: `Notes: ${reimbursement.notes}`, fontSize: 7.4 } }]
        : []),
    ],
  });

  cursorY += 5;

  // Summary Breakdown Tables: side-by-side when both fit cleanly on the current page,
  // stacked vertically with safe pagination if either table has many rows.
  const ptRows = Object.entries(paymentTypeTotals)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([pt, v]) => [safePdfText(pt), String(v.count), formatPdfINR(v.amount)]);

  const catRows = Object.entries(categoryTotals)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([cat, v]) => [safePdfText(cat), String(v.count), formatPdfINR(v.amount)]);

  const maxEstTableH = Math.max(ptRows.length, catRows.length, 1) * 7.5 + 14;
  const canFitSideBySide =
    ptRows.length <= 12 && catRows.length <= 12 && cursorY + maxEstTableH <= maxBodyY - 6;

  if (canFitSideBySide) {
    const halfGap = 6;
    const halfTableW = (contentWidth - halfGap) / 2; // 88mm each
    const startPage = getPdfCurrentPage(doc);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.6);
    doc.setTextColor(15, 23, 42);
    doc.text('Summary by Type of Payment', margin, cursorY);
    doc.text('Summary by Expense Category', margin + halfTableW + halfGap, cursorY);
    cursorY += 2.6;

    autoTable(doc, {
      startY: cursorY,
      tableWidth: halfTableW,
      margin: { top: topY, bottom: bottomMargin, left: margin, right: pageWidth - margin - halfTableW },
      willDrawPage: () => lh.ensureLetterhead(),
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.2, cellPadding: 1.7 },
      bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.6 },
      head: [['Payment Type', 'Txns', 'Total']],
      body: ptRows.length > 0 ? ptRows : [['-', '0', formatPdfINR(0)]],
      columnStyles: {
        0: { cellWidth: 48 },
        1: { cellWidth: 12, halign: 'center' },
        2: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
      },
    });
    const leftEndPage = getPdfCurrentPage(doc);
    const leftSummaryEndY = (doc as any).lastAutoTable?.finalY || cursorY + 20;

    doc.setPage(startPage);
    autoTable(doc, {
      startY: cursorY,
      tableWidth: halfTableW,
      margin: { top: topY, bottom: bottomMargin, left: margin + halfTableW + halfGap, right: margin },
      willDrawPage: () => lh.ensureLetterhead(),
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.2, cellPadding: 1.7 },
      bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.6 },
      head: [['Category', 'Txns', 'Total']],
      body: catRows.length > 0 ? catRows : [['-', '0', formatPdfINR(0)]],
      columnStyles: {
        0: { cellWidth: 48 },
        1: { cellWidth: 12, halign: 'center' },
        2: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
      },
    });
    const rightEndPage = getPdfCurrentPage(doc);
    const rightSummaryEndY = (doc as any).lastAutoTable?.finalY || cursorY + 20;

    const finalPage = Math.max(leftEndPage, rightEndPage);
    doc.setPage(finalPage);
    if (leftEndPage === rightEndPage) {
      cursorY = Math.max(leftSummaryEndY, rightSummaryEndY) + 6;
    } else if (leftEndPage > rightEndPage) {
      cursorY = leftSummaryEndY + 6;
    } else {
      cursorY = rightSummaryEndY + 6;
    }
  } else {
    // Stacked full-width fallback for large datasets (guaranteed zero overlap)
    if (cursorY + 18 > maxBodyY) {
      lh.addPage();
      cursorY = topY;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.6);
    doc.setTextColor(15, 23, 42);
    doc.text('Summary by Type of Payment', margin, cursorY);
    cursorY += 2.6;

    autoTable(doc, {
      startY: cursorY,
      tableWidth: contentWidth,
      margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
      willDrawPage: () => lh.ensureLetterhead(),
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.4, cellPadding: 1.8 },
      bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 1.6 },
      head: [['Payment Type', 'Transactions', 'Total Amount']],
      body: ptRows.length > 0 ? ptRows : [['-', '0', formatPdfINR(0)]],
      columnStyles: {
        0: { cellWidth: 112 },
        1: { cellWidth: 26, halign: 'center' },
        2: { cellWidth: 44, halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 5;

    if (cursorY + 18 > maxBodyY) {
      lh.addPage();
      cursorY = topY;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.6);
    doc.setTextColor(15, 23, 42);
    doc.text('Summary by Expense Category', margin, cursorY);
    cursorY += 2.6;

    autoTable(doc, {
      startY: cursorY,
      tableWidth: contentWidth,
      margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
      willDrawPage: () => lh.ensureLetterhead(),
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.4, cellPadding: 1.8 },
      bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 1.6 },
      head: [['Category', 'Transactions', 'Total Amount']],
      body: catRows.length > 0 ? catRows : [['-', '0', formatPdfINR(0)]],
      columnStyles: {
        0: { cellWidth: 112 },
        1: { cellWidth: 26, halign: 'center' },
        2: { cellWidth: 44, halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 6;
  }

  // Payout Slip & Director Signatory Section (dynamic height, clean page break)
  const leftBoxW = contentWidth * 0.55;
  const sigGap = contentWidth * 0.03;
  const rightBoxW = contentWidth - leftBoxW - sigGap;
  const rightBoxX = margin + leftBoxW + sigGap;

  const signatureContent = {
    companyName: company?.name || 'Ulpala Solution Pvt Ltd',
    useDualSigs: Boolean(branding.useAbcStyle && sigAnishaImg && sigAmanImg),
    sigAmanImg,
    sigAnishaImg,
    dualLeftLabel: 'Aman Yadav',
    dualLeftSub: 'Director',
    dualRightLabel: 'Anisha S. Ranjith',
    dualRightSub: 'Director',
    singleSignerName: 'Aman Yadav',
    singleSignerTitle: 'Authorised Signatory / Director',
    metaLine: `Verified by: ${reimbursement.approved_by_name}  |  Date: ${formatDate(
      reimbursement.payment_date
    )}`,
    authSealLine: `Digital Auth ID: ${reimbursement.id.slice(0, 12).toUpperCase()} (IT Act 2000)`,
  };

  const sigMeasured = measureSignatureBox(doc, rightBoxW, signatureContent);
  const sigRowH = Math.max(56, sigMeasured.height);
  const slipHeaderH = 4.2;

  if (cursorY + slipHeaderH + sigRowH > maxBodyY) {
    lh.addPage();
    cursorY = topY;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  doc.text('Company Payout Payment Slip Proof', margin, cursorY);

  const rowTopY = cursorY + 2.5;
  const hasSlipDriveLink = Boolean(reimbursement.payment_slip_drive_url);
  const slipImgAvailH = sigRowH - (hasSlipDriveLink ? 8.5 : 3);

  if (slipImage) {
    const availW = leftBoxW - 3;
    const scale = Math.min(availW / slipImage.width, slipImgAvailH / slipImage.height);
    const drawW = slipImage.width * scale;
    const drawH = slipImage.height * scale;
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, rowTopY, leftBoxW, sigRowH, 2, 2, 'FD');
    const imgX = margin + (leftBoxW - drawW) / 2;
    const imgY = rowTopY + 2 + (slipImgAvailH - drawH) / 2;
    doc.addImage(slipImage.dataUrl, 'JPEG', imgX, imgY, drawW, drawH);
    if (reimbursement.payment_slip_drive_url) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(2, 132, 199);
      doc.textWithLink('Open Payout Slip in Google Drive', margin + 3, rowTopY + sigRowH - 2.6, {
        url: reimbursement.payment_slip_drive_url,
      });
    }
  } else {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, rowTopY, leftBoxW, sigRowH, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Payout slip archived in Google Drive.', margin + leftBoxW / 2, rowTopY + sigRowH / 2, {
      align: 'center',
    });
    if (reimbursement.payment_slip_drive_url) {
      doc.setFontSize(7);
      doc.setTextColor(2, 132, 199);
      doc.textWithLink('Open Payout Slip in Google Drive', margin + 3, rowTopY + sigRowH - 2.6, {
        url: reimbursement.payment_slip_drive_url,
      });
    }
  }

  // Right: Director Signature Block (never overflows horizontally or vertically)
  drawSignatureBox(doc, rightBoxX, rowTopY, rightBoxW, sigRowH, signatureContent);

  cursorY = rowTopY + sigRowH + 4.5;

  // Legal Declaration, Tax Undertaking & Terms & Conditions (never dropped or overlapped)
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

  drawLegalBox(doc, {
    x: margin,
    y: cursorY,
    width: contentWidth,
    title: 'DECLARATION, STATUTORY COMPLIANCE (INDIA) & TERMS & CONDITIONS',
    paragraphs: legalParagraphs,
    maxBodyY,
    topY,
    onAddPage: lh.addPage,
  });

  // ============================================================================
  // PAGE 2+: DETAILED TRANSACTION SCHEDULE & ALL ATTACHED RECEIPT PROOFS
  // ============================================================================
  lh.addPage();

  let detailY = topY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  const schedLines = doc.splitTextToSize(
    safePdfText(`Detailed Schedule of Settled Transactions (${expenses.length} items)`),
    contentWidth
  ) as string[];
  doc.text(schedLines, margin, detailY);
  detailY += schedLines.length * 4.2 + 1.5;

  autoTable(doc, {
    startY: detailY,
    tableWidth: contentWidth,
    margin: { top: topY, bottom: bottomMargin, left: margin, right: margin },
    // MUST use willDrawPage so letterhead renders UNDERNEATH continuation rows
    willDrawPage: () => lh.ensureLetterhead(),
    rowPageBreak: 'avoid',
    styles: { overflow: 'linebreak', valign: 'top' },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
      cellPadding: 1.8,
    },
    bodyStyles: {
      fontSize: 6.7,
      textColor: [30, 41, 59],
      cellPadding: 1.7,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    head: [
      ['#', 'Receipt Code', 'Date', 'Type / Category', 'Merchant & Description', 'Ref / UTR', 'Status', 'Paid Amount'],
    ],
    body: [
      ...expenses.map((exp, idx) => {
        const alloc = allocMap.get(exp.id);
        const paidForThis = alloc ? alloc.allocated_amount : Number(exp.amount);
        const statusStr =
          alloc && alloc.status === 'partial'
            ? `Partial\n(${formatPdfINR(exp.amount)})`
            : 'Settled';
        const catStr = `${safePdfText(exp.payment_type)}\n${safePdfText(exp.category)}${
          exp.sub_category ? ` (${safePdfText(exp.sub_category)})` : ''
        }`;
        const descStr = exp.merchant_or_payee
          ? `${safePdfText(exp.merchant_or_payee)} — ${safePdfText(exp.description)}`
          : safePdfText(exp.description);
        return [
          String(idx + 1),
          safePdfText(exp.receipt_code),
          formatDate(exp.expense_date),
          catStr,
          descStr,
          safePdfText(exp.payment_id || '-'),
          statusStr,
          formatPdfINR(paidForThis),
        ];
      }),
      [
        '',
        '',
        '',
        '',
        {
          content: `TOTAL SETTLED (${expenses.length} transactions)`,
          styles: { fontStyle: 'bold', halign: 'right' },
        },
        '',
        '',
        {
          content: formatPdfINR(reimbursement.total_amount),
          styles: { fontStyle: 'bold', halign: 'right', textColor: [2, 132, 199] },
        },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 7, halign: 'center' },
      1: { cellWidth: 26, fontStyle: 'bold' },
      2: { cellWidth: 18 },
      3: { cellWidth: 26 },
      4: { cellWidth: 42 },
      5: { cellWidth: 23 },
      6: { cellWidth: 16 },
      7: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
    },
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
        loaded = await normalizeDataUrlToJpeg(driveBase64Map[att.drive_file_id], 1200, true);
      }
      if (!loaded && att.path) {
        const fetched = await fetchUrlAsJpeg(getReceiptImageUrl(att.path), 1200);
        if (fetched) {
          loaded = await normalizeDataUrlToJpeg(fetched.dataUrl, 1200, true);
        }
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
    lh.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      safePdfText(`Attached Receipt Screenshots & Proofs (${proofItems.length} photos — auto-cropped)`),
      margin,
      topY + 1.5
    );

    // Compact 3×3 grid (9 proofs per page instead of 4!) paired with auto-cropped UPI screenshots
    const cols = 3;
    const rows = 3;
    const perPage = cols * rows;
    const colGap = 4;
    const rowGap = 3.5;
    const colWidth = (contentWidth - colGap * (cols - 1)) / cols; // ~58mm each
    const headerOffset = topY + 6;
    const usableH = maxBodyY - headerOffset;
    const cardHeight = Math.min(64, (usableH - rowGap * (rows - 1)) / rows);

    for (let i = 0; i < proofItems.length; i++) {
      const item = proofItems[i];
      const posOnPage = i % perPage;
      if (i > 0 && posOnPage === 0) {
        lh.addPage();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text(
          safePdfText(`${reimbursement.voucher_code} — Transaction Proofs (cont.)`),
          margin,
          topY + 1.5
        );
      }

      const col = posOnPage % cols;
      const row = Math.floor(posOnPage / cols);
      const x = margin + col * (colWidth + colGap);
      const y = headerOffset + row * (cardHeight + rowGap);

      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(x, y, colWidth, cardHeight, 1.5, 1.5, 'FD');

      const innerW = colWidth - 3.6;
      const photoTag =
        item.totalForExpense > 1 ? ` (${item.index}/${item.totalForExpense})` : '';

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(15, 23, 42);
      const codeLines = (doc.splitTextToSize(
        safePdfText(`${item.expense.receipt_code}${photoTag}`),
        innerW
      ) as string[]).slice(0, 1);
      doc.text(codeLines, x + 1.8, y + 3.6);

      const subStartY = y + 6.4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.4);
      doc.setTextColor(71, 85, 105);
      const subline = safePdfText(
        `${formatDate(item.expense.expense_date)} | ${formatPdfINR(item.expense.amount)} | ${
          item.expense.merchant_or_payee || item.expense.description || '-'
        }`
      );
      const subLines = (doc.splitTextToSize(subline, innerW) as string[]).slice(0, 1);
      doc.text(subLines, x + 1.8, subStartY);

      const driveUrl = item.attachment.drive_file_url || item.expense.drive_file_url;
      const imgBoxX = x + 1.8;
      const imgBoxY = subStartY + 1.4;
      const linkReserve = driveUrl ? 4.4 : 1.5;
      const imgBoxW = innerW;
      const imgBoxH = Math.max(18, y + cardHeight - linkReserve - imgBoxY);

      if (item.imgData) {
        const scale = Math.min(imgBoxW / item.imgData.width, imgBoxH / item.imgData.height);
        const drawW = item.imgData.width * scale;
        const drawH = item.imgData.height * scale;
        const offsetX = imgBoxX + (imgBoxW - drawW) / 2;
        const offsetY = imgBoxY + (imgBoxH - drawH) / 2;
        doc.addImage(item.imgData.dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);
      } else {
        doc.setFontSize(6);
        doc.setTextColor(148, 163, 184);
        doc.text(
          'Open Drive link below',
          x + colWidth / 2,
          imgBoxY + imgBoxH / 2,
          { align: 'center' }
        );
      }

      if (driveUrl) {
        doc.setFontSize(5.4);
        doc.setTextColor(2, 132, 199);
        doc.textWithLink('Open Original in Drive', x + 1.8, y + cardHeight - 1.8, {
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
