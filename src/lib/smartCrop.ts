// ==============================================================================
// SHARED SMART AUTO-CROP HELPER (Screenshots + Camera Receipt Photos)
// Removes dead top/bottom/side margins (empty PhonePe/Paytm/GPay regions,
// Android/iOS status bar on tall screenshots, and uniform desk/shadow borders
// on camera photos of paper bills). Always non-destructive — Google Drive
// originals stay 100% untouched.
// ==============================================================================

export function smartCropCanvas(srcCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  if (sw < 120 || sh < 120) return srcCanvas;

  // Analyze on a fast downsampled grid
  const aw = Math.min(220, sw);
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

  const sampleRowBg = (rowIdx: number): [number, number, number] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const xStart = Math.floor(aw * 0.12);
    const xEnd = Math.floor(aw * 0.88);
    for (let x = xStart; x < xEnd; x += 2) {
      const p = pixelAt(x, rowIdx);
      r += p[0];
      g += p[1];
      b += p[2];
      n++;
    }
    return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
  };

  const sampleColBg = (colIdx: number): [number, number, number] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const yStart = Math.floor(ah * 0.15);
    const yEnd = Math.floor(ah * 0.85);
    for (let y = yStart; y < yEnd; y += 2) {
      const p = pixelAt(colIdx, y);
      r += p[0];
      g += p[1];
      b += p[2];
      n++;
    }
    return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
  };

  const rowHasContent = (y: number, bg: [number, number, number], thresh = 48, ratio = 0.015) => {
    let diffCount = 0;
    for (let x = 0; x < aw; x++) {
      if (colorDist(pixelAt(x, y), bg) > thresh) diffCount++;
    }
    return diffCount / aw > ratio;
  };

  const colHasContent = (x: number, bg: [number, number, number], thresh = 48, ratio = 0.015) => {
    let diffCount = 0;
    for (let y = 0; y < ah; y++) {
      if (colorDist(pixelAt(x, y), bg) > thresh) diffCount++;
    }
    return diffCount / ah > ratio;
  };

  // Detect whether edge is relatively uniform (works for both screenshots and clean photo margins)
  const isTallPhoneScreenshot = sh / sw >= 1.65;

  // 1. Trim dead bottom area
  const bottomBg = sampleRowBg(ah - 2);
  let bottomCut = ah;
  const maxBottomScanY = Math.floor(ah * 0.42);
  for (let y = ah - 1; y >= maxBottomScanY; y--) {
    if (rowHasContent(y, bottomBg, 48, 0.013)) {
      bottomCut = Math.min(ah, y + Math.max(4, Math.round(ah * 0.022)));
      break;
    }
  }

  // 2. Trim dead top area (plus status bar strip on tall phone screenshots)
  const topBg = sampleRowBg(1);
  let topCut = 0;
  const maxTopScan = isTallPhoneScreenshot ? Math.floor(ah * 0.16) : Math.floor(ah * 0.25);
  for (let y = 0; y < maxTopScan; y++) {
    if (rowHasContent(y, topBg, 48, 0.018)) {
      topCut = Math.max(0, y - Math.max(2, Math.round(ah * 0.014)));
      break;
    }
  }
  if (isTallPhoneScreenshot && topCut < Math.floor(ah * 0.032)) {
    const statusStripEnd = Math.floor(ah * 0.035);
    const belowStatusBg = sampleRowBg(Math.min(ah - 1, statusStripEnd + 2));
    if (!rowHasContent(statusStripEnd, belowStatusBg, 45, 0.025)) {
      topCut = statusStripEnd;
    }
  }

  // 3. Trim dead left & right margins (works for uniform side borders on screenshots & photos)
  const leftBg = sampleColBg(1);
  let leftCut = 0;
  for (let x = 0; x < Math.floor(aw * 0.22); x++) {
    if (colHasContent(x, leftBg, 48, 0.016)) {
      leftCut = Math.max(0, x - 3);
      break;
    }
  }
  const rightBg = sampleColBg(aw - 2);
  let rightCut = aw;
  for (let x = aw - 1; x >= Math.floor(aw * 0.78); x--) {
    if (colHasContent(x, rightBg, 48, 0.016)) {
      rightCut = Math.min(aw, x + 3);
      break;
    }
  }

  // Safety checks: never over-crop
  const cropW = rightCut - leftCut;
  const cropH = bottomCut - topCut;
  if (cropW < aw * 0.55 || cropH < ah * 0.42) {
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

export async function smartCropImageUrl(
  srcUrl: string,
  maxDim = 1600
): Promise<string | null> {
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
        const raw = document.createElement('canvas');
        raw.width = w;
        raw.height = h;
        const ctx = raw.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const cropped = smartCropCanvas(raw);
        resolve(cropped.toDataURL('image/jpeg', 0.9));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = srcUrl;
  });
}
