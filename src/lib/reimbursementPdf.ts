// ==============================================================================
// REIMBURSEMENT CA PDF GENERATOR
// Generates an itemized, audit-ready PDF containing settlement metadata,
// company payout payment slip, itemized expense schedule, and ALL attached
// screenshots / handwritten bills per transaction.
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

function formatPdfINR(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  return `Rs. ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Convert any browser-loadable image URL or DataURL into a clean JPEG DataURL
 * with exact pixel dimensions so jsPDF can embed WEBP/PNG/JPEG reliably.
 */
async function normalizeDataUrlToJpeg(
  srcUrl: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 1200;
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
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve({ dataUrl, width: w, height: h });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = srcUrl;
  });
}

async function fetchUrlAsJpeg(
  url: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!url) return null;
  if (url.startsWith('data:')) {
    return normalizeDataUrlToJpeg(url);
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
    return normalizeDataUrlToJpeg(readerDataUrl);
  } catch {
    return null;
  }
}

export interface GenerateReimbursementPdfOptions {
  reimbursement: Reimbursement;
  expenses: Expense[];
  company?: Company;
  slipLocalPreviewUrl?: string;
}

export async function generateReimbursementPdf({
  reimbursement: initialReimbursement,
  expenses: initialExpenses,
  company,
  slipLocalPreviewUrl,
}: GenerateReimbursementPdfOptions): Promise<void> {
  // 0. Always fetch latest rows from Supabase so drive_file_id / drive_file_url are never stale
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

  // 1. Collect all Google Drive file IDs we need to embed (payout slip + all expense attachments)
  const driveIds = new Set<string>();
  if (reimbursement.payment_slip_drive_id) {
    driveIds.add(reimbursement.payment_slip_drive_id);
  }
  for (const exp of expenses) {
    for (const att of getExpenseAttachments(exp)) {
      if (att.drive_file_id) driveIds.add(att.drive_file_id);
    }
  }

  // Fetch base64 images via Service Account proxy so Google Drive photos embed with zero CORS failure
  const driveBase64Map =
    driveIds.size > 0 ? await fetchDriveImagesBase64(Array.from(driveIds)) : {};

  // Resolve payout payment slip image
  let slipImage = slipLocalPreviewUrl ? await fetchUrlAsJpeg(slipLocalPreviewUrl) : null;
  if (!slipImage && reimbursement.payment_slip_path) {
    slipImage = await fetchUrlAsJpeg(getReceiptImageUrl(reimbursement.payment_slip_path));
  }
  if (!slipImage && reimbursement.payment_slip_drive_id && driveBase64Map[reimbursement.payment_slip_drive_id]) {
    slipImage = await normalizeDataUrlToJpeg(driveBase64Map[reimbursement.payment_slip_drive_id]);
  }

  // 2. Build PDF Document (A4 Portrait)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Header Banner
  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(14, 165, 233);
  doc.rect(0, 33, pageWidth, 1.2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('REIMBURSEMENT SETTLEMENT VOUCHER', margin, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(200, 220, 235);
  doc.text(
    `${company?.name || 'Company Account'}${company?.code ? ` (${company.code})` : ''}`,
    margin,
    21
  );
  doc.text(
    `Voucher No: ${reimbursement.voucher_code}   |   Settled Date: ${formatDate(reimbursement.payment_date)}`,
    margin,
    27
  );

  // Total Paid Badge Top Right
  doc.setFillColor(2, 132, 199);
  doc.roundedRect(pageWidth - margin - 52, 8, 52, 19, 2.5, 2.5, 'F');
  doc.setTextColor(224, 242, 254);
  doc.setFontSize(7.5);
  doc.text('TOTAL REIMBURSED', pageWidth - margin - 26, 14, { align: 'center' });
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(formatPdfINR(reimbursement.total_amount), pageWidth - margin - 26, 22, {
    align: 'center',
  });

  // 3. Settlement Metadata Block
  let cursorY = 42;
  doc.setDrawColor(220, 225, 230);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, cursorY, contentWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  const col1X = margin + 4;
  const col2X = margin + contentWidth / 2 + 2;

  doc.text(`Paid To: ${reimbursement.recipient_name} (${reimbursement.recipient_role_label})`, col1X, cursorY + 7);
  doc.text(`Approved By: ${reimbursement.approved_by_name}`, col2X, cursorY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Payment Method: ${reimbursement.payment_method}`, col1X, cursorY + 14);
  doc.text(`Paid From: ${reimbursement.paid_from}`, col2X, cursorY + 14);

  doc.text(`Payout UTR / Ref: ${reimbursement.payment_reference || 'N/A'}`, col1X, cursorY + 21);
  doc.text(`Transactions Included: ${expenses.length}`, col2X, cursorY + 21);

  if (reimbursement.notes) {
    doc.text(`Notes: ${reimbursement.notes.slice(0, 95)}`, col1X, cursorY + 28);
  } else if (reimbursement.recipient_email) {
    doc.text(`Recipient Email: ${reimbursement.recipient_email}`, col1X, cursorY + 28);
  }

  cursorY += 40;

  // 4. Itemized Expense Schedule Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Itemized Expenses Settled', margin, cursorY);
  cursorY += 3;

  const allocMap = new Map(
    (reimbursement.allocations || []).map((a) => [a.expense_id, a])
  );

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    bodyStyles: {
      fontSize: 7.6,
      textColor: [30, 41, 59],
      cellPadding: 2.2,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    head: [['#', 'Receipt Code', 'Date', 'Category', 'Merchant & Description', 'Ref / UTR', 'Status', 'Paid Amount']],
    body: [
      ...expenses.map((exp, idx) => {
        const alloc = allocMap.get(exp.id);
        const paidForThis = alloc ? alloc.allocated_amount : Number(exp.amount);
        const statusStr =
          alloc && alloc.status === 'partial'
            ? `Partial\n(${formatPdfINR(exp.amount)})`
            : 'Settled';
        const catStr = exp.sub_category ? `${exp.category}\n(${exp.sub_category})` : exp.category;
        const descStr = exp.merchant_or_payee
          ? `${exp.merchant_or_payee} — ${exp.description}`
          : exp.description;
        return [
          String(idx + 1),
          exp.receipt_code,
          formatDate(exp.expense_date),
          catStr,
          descStr.slice(0, 85),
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
        { content: `TOTAL SETTLED (${expenses.length} expenses)`, styles: { fontStyle: 'bold', halign: 'right' } },
        '',
        '',
        { content: formatPdfINR(reimbursement.total_amount), styles: { fontStyle: 'bold', textColor: [2, 132, 199] } },
      ],
    ],
  });

  const finalY = (doc as any).lastAutoTable?.finalY || cursorY + 40;
  cursorY = finalY + 8;

  // 5. Payout Payment Slip Section
  if (cursorY > pageHeight - 75) {
    doc.addPage();
    cursorY = margin;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Company Payout Payment Slip (Bank / UPI Transfer Proof)', margin, cursorY);
  cursorY += 4;

  if (slipImage) {
    const maxW = contentWidth;
    const maxH = Math.min(82, pageHeight - cursorY - 22);
    const scale = Math.min(maxW / slipImage.width, maxH / slipImage.height);
    const drawW = slipImage.width * scale;
    const drawH = slipImage.height * scale;

    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, cursorY, drawW + 2, drawH + 2);
    doc.addImage(slipImage.dataUrl, 'JPEG', margin + 1, cursorY + 1, drawW, drawH);
    cursorY += drawH + 6;
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      reimbursement.payment_slip_drive_url
        ? `Slip Drive URL: ${reimbursement.payment_slip_drive_url}`
        : 'Payout slip image attached in system archive.',
      margin,
      cursorY + 4
    );
    cursorY += 10;
  }

  if (reimbursement.payment_slip_drive_url) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(2, 132, 199);
    doc.textWithLink('Open Payout Slip in Google Drive', margin, cursorY, {
      url: reimbursement.payment_slip_drive_url,
    });
    cursorY += 6;
  }

  // 6. All Attached Receipt Screenshots Appendix (every uploaded photo for every expense)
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
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Attached Receipts & Payment Proofs (${proofItems.length} total screenshots)`,
      margin,
      margin + 4
    );

    const colWidth = (contentWidth - 6) / 2;
    const cardHeight = 116;
    const headerOffset = margin + 12;

    for (let i = 0; i < proofItems.length; i++) {
      const item = proofItems[i];
      const posOnPage = i % 4;
      if (i > 0 && posOnPage === 0) {
        doc.addPage();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `${reimbursement.voucher_code} — Receipt Proofs (cont.)`,
          margin,
          margin + 4
        );
      }

      const col = posOnPage % 2;
      const row = Math.floor(posOnPage / 2);
      const x = margin + col * (colWidth + 6);
      const y = headerOffset + row * (cardHeight + 8);

      // Card container
      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(x, y, colWidth, cardHeight, 2, 2, 'FD');

      // Caption bar
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      const photoTag =
        item.totalForExpense > 1 ? ` (Photo ${item.index}/${item.totalForExpense})` : '';
      doc.text(`${item.expense.receipt_code}${photoTag}`, x + 3, y + 5.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      const subline = `${formatDate(item.expense.expense_date)} | ${formatPdfINR(item.expense.amount)} | ${(
        item.expense.merchant_or_payee || item.expense.description
      ).slice(0, 28)}`;
      doc.text(subline, x + 3, y + 10);

      // Image area
      const imgBoxX = x + 3;
      const imgBoxY = y + 13;
      const imgBoxW = colWidth - 6;
      const imgBoxH = cardHeight - 21;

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
        doc.text('Preview archived in Google Drive', x + colWidth / 2, y + cardHeight / 2, {
          align: 'center',
        });
      }

      const driveUrl = item.attachment.drive_file_url || item.expense.drive_file_url;
      if (driveUrl) {
        doc.setFontSize(7);
        doc.setTextColor(2, 132, 199);
        doc.textWithLink('Open Original in Google Drive', x + 3, y + cardHeight - 3, {
          url: driveUrl,
        });
      }
    }
  }

  const safeName = reimbursement.recipient_name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${reimbursement.voucher_code}_${safeName}.pdf`);
}
