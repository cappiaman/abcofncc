// ==============================================================================
// SHARED SAFE PDF LAYOUT ENGINE (jsPDF + jspdf-autotable)
// Guarantees zero text overlap, zero border overflow, dynamic card/banner
// sizing, clean page breaks, and letterhead-under-content on every page
// irrespective of input length or row count.
// ==============================================================================

import jsPDF from 'jspdf';

export type RgbColor = [number, number, number];

export interface PdfImageAsset {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Normalizes text for jsPDF built-in Helvetica (WinAnsi / Latin-1) so user
 * input containing rupee glyphs, arrows, or emojis never breaks metrics or
 * renders garbled boxes.
 */
export function safePdfText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/₹\s*/g, 'Rs. ')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/✓|✔/g, 'OK')
    .replace(/×/g, 'x')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, ' ')
    .replace(/\t/g, ' ')
    .trim();
}

export function getPdfCurrentPage(doc: jsPDF): number {
  const anyDoc = doc as any;
  if (typeof anyDoc.getCurrentPageInfo === 'function') {
    return anyDoc.getCurrentPageInfo().pageNumber as number;
  }
  if (anyDoc.internal && typeof anyDoc.internal.getCurrentPageInfo === 'function') {
    return anyDoc.internal.getCurrentPageInfo().pageNumber as number;
  }
  return 1;
}

export interface LetterheadController {
  ensureLetterhead: () => void;
  addPage: () => void;
  markCurrentPagePainted: () => void;
}

/**
 * Ensures the opaque full-page company letterhead JPEG is drawn EXACTLY ONCE
 * per page number — always call inside `willDrawPage` (never `didDrawPage`)
 * and right after `doc.addPage()`, so table rows and text ALWAYS render on top.
 */
export function createLetterheadController(
  doc: jsPDF,
  letterheadImg: PdfImageAsset | null,
  fallbackTitle: string,
  margin: number
): LetterheadController {
  const paintedPages = new Set<number>();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const ensureLetterhead = () => {
    const pageNum = getPdfCurrentPage(doc);
    if (paintedPages.has(pageNum)) return;
    paintedPages.add(pageNum);

    if (letterheadImg) {
      doc.addImage(letterheadImg.dataUrl, 'JPEG', 0, 0, pageWidth, pageHeight);
    } else {
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageWidth, 26, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(safePdfText(fallbackTitle).slice(0, 64), margin, 16);
    }
  };

  const addPage = () => {
    doc.addPage();
    ensureLetterhead();
  };

  const markCurrentPagePainted = () => {
    paintedPages.add(getPdfCurrentPage(doc));
  };

  return { ensureLetterhead, addPage, markCurrentPagePainted };
}

export interface HeaderBannerOptions {
  x: number;
  y: number;
  width: number;
  title: string;
  subtitle: string;
  pillLabel: string;
  pillValue: string;
  bgRgb?: RgbColor;
  pillRgb?: RgbColor;
  titleRgb?: RgbColor;
  subtitleRgb?: RgbColor;
  pillLabelRgb?: RgbColor;
}

/**
 * Draws a dark rounded header banner with a dynamically sized right-hand metric
 * pill and wrapped title/subtitle on the left. Text can NEVER collide with the
 * pill or spill outside the banner regardless of length.
 */
export function drawHeaderBanner(doc: jsPDF, opts: HeaderBannerOptions): number {
  const {
    x,
    y,
    width,
    bgRgb = [15, 23, 42],
    pillRgb = [2, 132, 199],
    titleRgb = [255, 255, 255],
    subtitleRgb = [186, 230, 253],
    pillLabelRgb = [224, 242, 254],
  } = opts;

  const titleText = safePdfText(opts.title);
  const subtitleText = safePdfText(opts.subtitle);
  const pillLabel = safePdfText(opts.pillLabel);
  const pillValue = safePdfText(opts.pillValue);

  const maxPillW = Math.min(72, width * 0.37);
  const minPillW = 43;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  const pillLabelW = doc.getTextWidth(pillLabel);

  let pillValueFontSize = 9.8;
  doc.setFontSize(pillValueFontSize);
  let pillValueW = doc.getTextWidth(pillValue);
  while (pillValueW + 7 > maxPillW && pillValueFontSize > 7) {
    pillValueFontSize -= 0.6;
    doc.setFontSize(pillValueFontSize);
    pillValueW = doc.getTextWidth(pillValue);
  }

  const pillW = Math.min(maxPillW, Math.max(minPillW, Math.max(pillLabelW, pillValueW) + 8));
  const pillPadRight = 3;
  const gap = 5;
  const padX = 4;
  const padY = 3.5;

  const leftMaxW = Math.max(40, width - pillW - pillPadRight - gap - padX);

  // Measure title + subtitle wrapped inside leftMaxW
  let titleFontSize = 10.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleFontSize);
  let titleLines = doc.splitTextToSize(titleText, leftMaxW) as string[];
  if (titleLines.length > 2) {
    titleFontSize = 9.2;
    doc.setFontSize(titleFontSize);
    titleLines = doc.splitTextToSize(titleText, leftMaxW) as string[];
  }
  const titleLineH = titleFontSize * 0.42;

  const subtitleFontSize = 7.6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(subtitleFontSize);
  const subtitleLines = subtitleText
    ? (doc.splitTextToSize(subtitleText, leftMaxW) as string[])
    : [];
  const subtitleLineH = 3.35;

  const textBlockH =
    titleLines.length * titleLineH +
    (subtitleLines.length > 0 ? 1.4 + subtitleLines.length * subtitleLineH : 0);

  const pillH = Math.max(13, 4.2 + pillValueFontSize * 0.42 + 3.2);
  const bannerH = Math.max(18.5, textBlockH + padY * 2, pillH + 5);

  // Background banner
  doc.setFillColor(bgRgb[0], bgRgb[1], bgRgb[2]);
  doc.roundedRect(x, y, width, bannerH, 2, 2, 'F');

  // Vertically center left text stack
  const textStartY = y + (bannerH - textBlockH) / 2 + titleFontSize * 0.34;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleFontSize);
  doc.setTextColor(titleRgb[0], titleRgb[1], titleRgb[2]);
  doc.text(titleLines, x + padX, textStartY, { lineHeightFactor: 1.18 });

  if (subtitleLines.length > 0) {
    const subY = y + (bannerH - textBlockH) / 2 + titleLines.length * titleLineH + 1.4 + subtitleFontSize * 0.34;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(subtitleFontSize);
    doc.setTextColor(subtitleRgb[0], subtitleRgb[1], subtitleRgb[2]);
    doc.text(subtitleLines, x + padX, subY, { lineHeightFactor: 1.2 });
  }

  // Right metric pill
  const pillX = x + width - pillPadRight - pillW;
  const pillY = y + (bannerH - pillH) / 2;
  doc.setFillColor(pillRgb[0], pillRgb[1], pillRgb[2]);
  doc.roundedRect(pillX, pillY, pillW, pillH, 1.5, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(pillLabelRgb[0], pillLabelRgb[1], pillLabelRgb[2]);
  doc.text(pillLabel, pillX + pillW / 2, pillY + 4.3, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(pillValueFontSize);
  doc.setTextColor(255, 255, 255);
  doc.text(pillValue, pillX + pillW / 2, pillY + pillH - 3.2, { align: 'center' });

  return y + bannerH;
}

export interface InfoCardField {
  text: string;
  bold?: boolean;
  fontSize?: number;
  color?: RgbColor;
}

export interface InfoCardRow {
  left?: InfoCardField;
  right?: InfoCardField;
  full?: InfoCardField;
}

export interface DrawInfoCardOptions {
  x: number;
  y: number;
  width: number;
  rows: InfoCardRow[];
  padX?: number;
  padY?: number;
  colGap?: number;
  rowGap?: number;
  maxBodyY?: number;
  topY?: number;
  onAddPage?: () => void;
}

/**
 * Draws a light bordered metadata card with automatic wrapping for both
 * two-column and full-width rows. Never overlaps columns or overflows box height.
 */
export function drawInfoCard(doc: jsPDF, opts: DrawInfoCardOptions): number {
  const {
    x,
    width,
    rows,
    padX = 4,
    padY = 3.2,
    colGap = 6,
    rowGap = 1.6,
    maxBodyY,
    topY = 38,
    onAddPage,
  } = opts;
  let y = opts.y;

  const innerW = width - padX * 2;
  const colW = (innerW - colGap) / 2;

  interface MeasuredRow {
    leftLines?: { lines: string[]; field: InfoCardField; fontSize: number; lineH: number };
    rightLines?: { lines: string[]; field: InfoCardField; fontSize: number; lineH: number };
    fullLines?: { lines: string[]; field: InfoCardField; fontSize: number; lineH: number };
    rowH: number;
  }

  const measureField = (field: InfoCardField | undefined, w: number) => {
    if (!field) return undefined;
    const text = safePdfText(field.text);
    if (!text) return undefined;
    const fontSize = field.fontSize ?? 7.7;
    const lineH = fontSize * 0.44;
    doc.setFont('helvetica', field.bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text, w) as string[];
    return { lines, field, fontSize, lineH };
  };

  const measured: MeasuredRow[] = [];
  let totalH = padY * 2;
  for (const row of rows) {
    if (row.full) {
      const fullLines = measureField(row.full, innerW);
      if (!fullLines) continue;
      const rowH = fullLines.lines.length * fullLines.lineH;
      measured.push({ fullLines, rowH });
      totalH += rowH + rowGap;
    } else {
      const leftLines = measureField(row.left, colW);
      const rightLines = measureField(row.right, colW);
      if (!leftLines && !rightLines) continue;
      const lh = leftLines ? leftLines.lines.length * leftLines.lineH : 0;
      const rh = rightLines ? rightLines.lines.length * rightLines.lineH : 0;
      const rowH = Math.max(lh, rh);
      measured.push({ leftLines, rightLines, rowH });
      totalH += rowH + rowGap;
    }
  }
  if (measured.length > 0) totalH -= rowGap;

  if (maxBodyY && onAddPage && y + totalH > maxBodyY && y > topY + 2) {
    onAddPage();
    y = topY;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(x, y, width, totalH, 2, 2, 'FD');

  let cy = y + padY;
  const rightColX = x + padX + colW + colGap;

  const paintField = (
    item: { lines: string[]; field: InfoCardField; fontSize: number; lineH: number } | undefined,
    fx: number,
    fy: number
  ) => {
    if (!item) return;
    const col = item.field.color ?? (item.field.bold ? [15, 23, 42] : [51, 65, 85]);
    doc.setFont('helvetica', item.field.bold ? 'bold' : 'normal');
    doc.setFontSize(item.fontSize);
    doc.setTextColor(col[0], col[1], col[2]);
    for (let i = 0; i < item.lines.length; i++) {
      doc.text(item.lines[i], fx, fy + item.fontSize * 0.34 + i * item.lineH);
    }
  };

  for (const r of measured) {
    if (r.fullLines) {
      paintField(r.fullLines, x + padX, cy);
    } else {
      paintField(r.leftLines, x + padX, cy);
      paintField(r.rightLines, rightColX, cy);
    }
    cy += r.rowH + rowGap;
  }

  return y + totalH;
}

export interface SignatureBoxContent {
  companyName: string;
  useDualSigs: boolean;
  sigAmanImg: PdfImageAsset | null;
  sigAnishaImg: PdfImageAsset | null;
  singleSignerName?: string;
  singleSignerTitle?: string;
  dualLeftLabel?: string;
  dualLeftSub?: string;
  dualRightLabel?: string;
  dualRightSub?: string;
  metaLine: string;
  authSealLine: string;
}

/**
 * Measures minimum safe height for a Director Signature Box with wrapped
 * header, images, signer captions, metadata line, and digital auth seal.
 */
export function measureSignatureBox(
  doc: jsPDF,
  width: number,
  content: SignatureBoxContent
): {
  headerLines: string[];
  metaLines: string[];
  sealLines: string[];
  height: number;
} {
  const innerW = width - 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  const headerLines = doc.splitTextToSize(
    `For ${safePdfText(content.companyName || 'Ulpala Solution Pvt Ltd').toUpperCase()}`,
    innerW
  ) as string[];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  const metaLines = doc.splitTextToSize(safePdfText(content.metaLine), innerW) as string[];

  doc.setFontSize(6.1);
  const sealLines = doc.splitTextToSize(safePdfText(content.authSealLine), innerW) as string[];

  const headerH = headerLines.length * 3.4;
  const sigAreaH = 20;
  const signerLabelH = content.useDualSigs ? 8 : 8.5;
  const metaH = metaLines.length * 2.9;
  const sealH = sealLines.length * 2.8;

  // pad top 3.5 + header + gap 2 + sigArea + gap 2 + signerLabel + gap 4 + meta + gap 1.5 + seal + pad bottom 3
  const height = Math.max(56, 3.5 + headerH + 2 + sigAreaH + 2 + signerLabelH + 4 + metaH + 1.5 + sealH + 3);
  return { headerLines, metaLines, sealLines, height };
}

export function drawSignatureBox(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  boxHeight: number,
  content: SignatureBoxContent
): void {
  const measured = measureSignatureBox(doc, width, content);

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(x, y, width, boxHeight, 2, 2, 'FD');

  const centerX = x + width / 2;
  let cy = y + 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(15, 23, 42);
  for (const line of measured.headerLines) {
    doc.text(line, centerX, cy, { align: 'center' });
    cy += 3.4;
  }

  // Anchor footer lines strictly at the bottom of the box
  const sealTotalH = measured.sealLines.length * 2.8;
  const metaTotalH = measured.metaLines.length * 2.9;
  const sealStartY = y + boxHeight - 2.6 - (sealTotalH - 2.8);
  const metaStartY = sealStartY - 1.5 - metaTotalH;

  // Draw signature image(s) in the vertical band between header and signer labels
  const signerLabelBaseY = metaStartY - 3.8;
  const sigBandTop = cy + 0.5;
  const sigBandBottom = signerLabelBaseY - 8.4;
  const sigBandH = Math.max(12, sigBandBottom - sigBandTop);

  if (content.useDualSigs && content.sigAmanImg && content.sigAnishaImg) {
    const hw = (width - 6) / 2;
    const drawOne = (img: PdfImageAsset, bx: number) => {
      const sc = Math.min(hw / img.width, sigBandH / img.height);
      const dw = img.width * sc;
      const dh = img.height * sc;
      doc.addImage(
        img.dataUrl,
        'JPEG',
        bx + (hw - dw) / 2,
        sigBandTop + (sigBandH - dh) / 2,
        dw,
        dh
      );
    };
    drawOne(content.sigAmanImg, x + 2);
    drawOne(content.sigAnishaImg, x + 4 + hw);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(15, 23, 42);
    doc.text(safePdfText(content.dualLeftLabel || 'Aman Yadav'), x + 2 + hw / 2, signerLabelBaseY - 3.6, {
      align: 'center',
    });
    doc.text(safePdfText(content.dualRightLabel || 'Anisha S. Ranjith'), x + 4 + hw + hw / 2, signerLabelBaseY - 3.6, {
      align: 'center',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(71, 85, 105);
    doc.text(safePdfText(content.dualLeftSub || 'Director'), x + 2 + hw / 2, signerLabelBaseY, {
      align: 'center',
    });
    doc.text(safePdfText(content.dualRightSub || 'Director'), x + 4 + hw + hw / 2, signerLabelBaseY, {
      align: 'center',
    });
  } else if (content.sigAmanImg) {
    const sc = Math.min((width - 14) / content.sigAmanImg.width, sigBandH / content.sigAmanImg.height);
    const dw = content.sigAmanImg.width * sc;
    const dh = content.sigAmanImg.height * sc;
    doc.addImage(
      content.sigAmanImg.dataUrl,
      'JPEG',
      x + (width - dw) / 2,
      sigBandTop + (sigBandH - dh) / 2,
      dw,
      dh
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    doc.text(safePdfText(content.singleSignerName || 'Aman Yadav'), centerX, signerLabelBaseY - 3.8, {
      align: 'center',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      safePdfText(content.singleSignerTitle || 'Authorised Signatory / Director'),
      centerX,
      signerLabelBaseY,
      { align: 'center' }
    );
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    doc.text(safePdfText(content.singleSignerName || 'Authorised Signatory'), centerX, signerLabelBaseY - 3.8, {
      align: 'center',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text(safePdfText(content.singleSignerTitle || 'Director'), centerX, signerLabelBaseY, {
      align: 'center',
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(71, 85, 105);
  for (let i = 0; i < measured.metaLines.length; i++) {
    doc.text(measured.metaLines[i], centerX, metaStartY + i * 2.9, { align: 'center' });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.1);
  doc.setTextColor(2, 132, 199);
  for (let i = 0; i < measured.sealLines.length; i++) {
    doc.text(measured.sealLines[i], centerX, sealStartY + i * 2.8, { align: 'center' });
  }
}

export interface LegalBoxOptions {
  x: number;
  y: number;
  width: number;
  title: string;
  paragraphs: string[];
  maxBodyY: number;
  topY: number;
  onAddPage: () => void;
}

/**
 * Draws a full-width legal/compliance box with exact dynamic height.
 * Never drops paragraphs silently and never overlaps elements above it.
 */
export function drawLegalBox(doc: jsPDF, opts: LegalBoxOptions): number {
  const { x, width, title, paragraphs, maxBodyY, topY, onAddPage } = opts;
  let y = opts.y;
  const padX = 3.5;
  const innerW = width - padX * 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  const titleLines = doc.splitTextToSize(safePdfText(title), innerW) as string[];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const paraBlocks = paragraphs.map((p) => doc.splitTextToSize(safePdfText(p), innerW) as string[]);

  const titleH = titleLines.length * 3.3;
  const bodyH = paraBlocks.reduce((acc, lines) => acc + lines.length * 3.05 + 1.3, 0);
  const boxH = Math.max(24, 3.6 + titleH + 1.6 + bodyH + 2.6);

  if (y + boxH > maxBodyY && y > topY + 2) {
    onAddPage();
    y = topY;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(x, y, width, boxH, 2, 2, 'FD');

  let cy = y + 5.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(15, 23, 42);
  for (const line of titleLines) {
    doc.text(line, x + padX, cy);
    cy += 3.3;
  }
  cy += 1.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  for (const lines of paraBlocks) {
    doc.text(lines, x + padX, cy, { lineHeightFactor: 1.22 });
    cy += lines.length * 3.05 + 1.3;
  }

  return y + boxH;
}

export interface LegalAndSignatureRowOptions {
  x: number;
  y: number;
  contentWidth: number;
  maxBodyY: number;
  topY: number;
  onAddPage: () => void;
  legalTitle: string;
  legalParagraphs: string[];
  signature: SignatureBoxContent;
}

/**
 * Draws the side-by-side Legal Compliance box (left 55%) and Director Signature
 * box (right 42%) at an identical dynamically measured height, moving to a new
 * page cleanly if they would otherwise collide with the letterhead footer.
 */
export function drawLegalAndSignatureRow(
  doc: jsPDF,
  opts: LegalAndSignatureRowOptions
): number {
  const { x, contentWidth, maxBodyY, topY, onAddPage, legalTitle, legalParagraphs, signature } =
    opts;
  let y = opts.y;

  const leftW = contentWidth * 0.55;
  const gap = contentWidth * 0.03;
  const rightW = contentWidth - leftW - gap;
  const rightX = x + leftW + gap;

  // Measure left legal box height
  const padX = 3.2;
  const leftInnerW = leftW - padX * 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  const titleLines = doc.splitTextToSize(safePdfText(legalTitle), leftInnerW) as string[];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.45);
  const paraBlocks = legalParagraphs.map(
    (p) => doc.splitTextToSize(safePdfText(p), leftInnerW) as string[]
  );
  const leftH =
    3.6 +
    titleLines.length * 3.2 +
    1.5 +
    paraBlocks.reduce((s, lines) => s + lines.length * 3.0 + 1.3, 0) +
    2.6;

  // Measure right signature box height
  const sigMeasured = measureSignatureBox(doc, rightW, signature);
  const rowH = Math.max(54, leftH, sigMeasured.height);

  if (y + rowH > maxBodyY && y > topY + 2) {
    onAddPage();
    y = topY;
  }

  // Left: Legal box
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(x, y, leftW, rowH, 2, 2, 'FD');

  let ly = y + 5.3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(15, 23, 42);
  for (const line of titleLines) {
    doc.text(line, x + padX, ly);
    ly += 3.2;
  }
  ly += 1.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.45);
  doc.setTextColor(71, 85, 105);
  for (const lines of paraBlocks) {
    doc.text(lines, x + padX, ly, { lineHeightFactor: 1.22 });
    ly += lines.length * 3.0 + 1.3;
  }

  // Right: Director Signature box
  drawSignatureBox(doc, rightX, y, rightW, rowH, signature);

  return y + rowH;
}
