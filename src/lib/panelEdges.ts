// Score a boundary by how consistently it crosses the panel. Limit the
// contribution of each sample so a few dark letters cannot dominate a fold.
function lineScore(pixels: ImageData, horizontal: boolean, start: number, end: number, position: number) {
  const { width, height, data } = pixels;
  const pos = Math.round(position);
  if (pos < 2 || pos >= (horizontal ? height : width) - 2) return 0;
  let total = 0, supported = 0;
  for (let n = 0; n < 80; n++) {
    const along = Math.round(start + (end - start) * (.06 + .88 * n / 79));
    const offset = (horizontal ? pos * width + along : along * width + pos) * 4;
    const stride = (horizontal ? width : 1) * 8;
    let contrast = 0;
    for (let c = 0; c < 3; c++) contrast += Math.abs(data[offset + stride + c] - data[offset - stride + c]) / 3;
    if (contrast >= 8) supported++;
    total += Math.min(contrast, 45);
  }
  return supported >= 48 ? total : 0;
}

// A shallow paper crease produces a ridge or shadow with similar paper on both
// sides. Measure it across the panel, allowing a small lean in the scanned fold.
function creaseNear(pixels: ImageData, top: number, bottom: number, hint: number, radius: number) {
  const {width, height, data} = pixels;
  const first = Math.max(8, Math.ceil(hint - radius));
  const last = Math.min(width - 9, Math.floor(hint + radius));
  const length = last - first + 1;
  if (length < 1 || bottom - top < 30) return null;
  const rows = 64;
  const evidence = new Float32Array(rows * length);
  for (let row = 0; row < rows; row++) {
    const y = Math.round(top + (bottom - top) * (.06 + .88 * row / (rows - 1)));
    if (y < 0 || y >= height) continue;
    for (let x = first; x <= last; x++) {
      const i = (y * width + x) * 4;
      // Compare neutral paper flanking the line in every channel. Colored
      // artwork and abrupt ink-to-paper steps should contribute no evidence.
      const left = i - 6 * 4, right = i + 6 * 4;
      let low = 255, high = 0, difference = 0;
      for (let channel = 0; channel < 3; channel++) {
        const a = data[left + channel], b = data[right + channel];
        low = Math.min(low, a, b);
        high = Math.max(high, a, b);
        difference += (a + b) / 2 - data[i + channel];
      }
      if (low < 145 || high - low > 26) continue;
      const dark = difference / 3;
      if (dark >= 2 && dark <= 28) evidence[row * length + x - first] = Math.min(10, dark);
    }
  }
  let bestScore = 0;
  let best = null;
  const drift = Math.ceil((bottom - top) * .012);
  for (let x = 0; x < length; x++) {
    for (let lean = -drift; lean <= drift; lean++) {
      let score = 0, support = 0;
      for (let row = 0; row < rows; row++) {
        const col = x + Math.round((row / (rows - 1) - .5) * 2 * lean);
        if (col < 0 || col >= length) continue;
        const value = evidence[row * length + col];
        if (value > 0) support++;
        score += value;
      }
      score *= 1 - .30 * Math.abs(first + x - hint) / radius;
      if (support >= rows * .55 && score > rows * 2 && score > bestScore) {
        bestScore = score;
        best = { value: first + x, score };
      }
    }
  }
  return best;
}

export function fitPanelAxis(pixels: ImageData, horizontal: boolean, start: number, end: number,
  low: number, high: number, lockedSpan: number | null, radius: number) {
  const limit = horizontal ? pixels.height : pixels.width;
  function search(hint: number, span: number | null) {
    let best = hint, bestScore = 0;
    for (let pos = Math.max(0, Math.ceil(hint - radius));
      pos <= Math.min(limit - (span ?? 0), Math.floor(hint + radius)); pos++) {
      let score = lineScore(pixels, horizontal, start, end, pos);
      // A strong fold on either side locates the entire locked panel,
      // including the opposite edge when it is white paper on white paper.
      if (span !== null) score += lineScore(pixels, horizontal, start, end, pos + span);
      score *= 1 - .35 * Math.abs(pos - hint) / radius;
      if (score > bestScore) { best = pos; bestScore = score; }
    }
    return { value: best, found: Number(bestScore > 0) };
  }
  const leftFold = horizontal ? null : creaseNear(pixels, start, end, low, radius);
  const rightFold = horizontal ? null : creaseNear(pixels, start, end, high, radius);
  if (lockedSpan !== null) {
    if (leftFold || rightFold) {
      const x = leftFold && leftFold.score >= (rightFold?.score ?? 0) ? leftFold.value : rightFold!.value - lockedSpan;
      if (x >= 0 && x + lockedSpan <= limit) return { low: x, high: x + lockedSpan, found: 1 };
    }
    const edge = search((low + high - lockedSpan) / 2, lockedSpan);
    return { low: edge.value, high: edge.value + lockedSpan, found: edge.found };
  }
  const a = leftFold ? { ...leftFold, found: 1 } : search(low, null);
  const b = rightFold ? { ...rightFold, found: 1 } : search(high, null);
  return { low: a.value, high: b.value, found: a.found + b.found };
}

// A strong vertical boundary near the middle of a locked crop can be
// either panel's fold. Only offer both sides when both widths fit the scan.
export function findStraddledFold(pixels: ImageData, top: number, bottom: number,
  left: number, right: number, span: number) {
  const middle = (left + right) / 2;
  const start = Math.max(Math.ceil(span), Math.ceil(middle - span * .09));
  const end = Math.min(Math.floor(pixels.width - span), Math.floor(middle + span * .09));
  let bestScore = 80 * 30;
  let fold: number | null = null;
  for (let x = start; x <= end; x++) {
    const score = lineScore(pixels, false, top, bottom, x);
    if (score > bestScore) { fold = x; bestScore = score; }
  }
  if (fold === null) return null;
  // An already aligned panel can also have a strong printed divider.
  // Give its existing outer boundaries precedence when they have support.
  for (const edge of [left, right]) {
    for (let x = Math.round(edge - 3); x <= edge + 3; x++) {
      if (lineScore(pixels, false, top, bottom, x) >= bestScore * .90) return null;
    }
  }
  return fold;
}
