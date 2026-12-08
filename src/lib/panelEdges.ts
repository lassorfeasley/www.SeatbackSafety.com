type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>;

// Score a boundary by how consistently it crosses the panel. Limit the
// contribution of each sample so a few dark letters cannot dominate a fold.

function lineScore(pixels: Pixels, horizontal: boolean, start: number, end: number, position: number) {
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
function creaseNear(pixels: Pixels, horizontal: boolean, top: number, bottom: number, hint: number, radius: number, wholeScan = false) {
  const {width, height, data} = pixels;
  const across = horizontal ? height : width, along = horizontal ? width : height;
  const stride = horizontal ? width : 1;
  const first = Math.max(8, Math.ceil(hint - radius));
  const last = Math.min(across - 9, Math.floor(hint + radius));
  const length = last - first + 1;
  if (length < 1 || bottom - top < 30) return null;
  const rows = 64;
  const evidence = new Float32Array(rows * length);
  for (let row = 0; row < rows; row++) {
    const y = Math.round(top + (bottom - top) * (.06 + .88 * row / (rows - 1)));
    if (y < 0 || y >= along) continue;
    for (let x = first; x <= last; x++) {
      const i = (horizontal ? x * width + y : y * width + x) * 4;
      // Similar colors on both flanks and a coherent luminance change
      // through the middle can reveal either a shadow or a highlight.
      const left = i - 24 * stride, right = i + 24 * stride;
      let flankDifference = 0, minChange = Infinity, maxChange = -Infinity, total = 0;
      for (let channel = 0; channel < 3; channel++) {
        const a = data[left + channel], b = data[right + channel];
        const change = (a + b) / 2 - data[i + channel];
        flankDifference = Math.max(flankDifference, Math.abs(a - b));
        minChange = Math.min(minChange, change);
        maxChange = Math.max(maxChange, change);
        total += change;
      }
      const contrast = Math.abs(total / 3);
      if (contrast >= flankDifference / 2 + 1 && flankDifference <= 12 && maxChange - minChange <= 10 && contrast >= 2 && contrast <= 28) {
        evidence[row * length + x - first] = Math.min(10, contrast);
      }
    }
  }
  let bestScore = 0;
  let best = null;
  const drift = Math.ceil((bottom - top) * (wholeScan ? .034 : .012));
  for (let x = 0; x < length; x++) {
    for (let lean = -drift; lean <= drift; lean++) {
      let score = 0, support = 0, firstRow = rows, lastRow = -1;
      for (let row = 0; row < rows; row++) {
        const col = x + Math.round((row / (rows - 1) - .5) * 2 * lean);
        if (col < 0 || col >= length) continue;
        const value = evidence[row * length + col];
        if (value > 0) {
          support++;
          firstRow = Math.min(firstRow, row);
          lastRow = row;
        }
        score += value;
      }
      if (wholeScan && (support < rows * .7 || lastRow - firstRow < rows * .8)) continue;
      if (!wholeScan) score *= 1 - .30 * Math.abs(first + x - hint) / radius;
      if (support >= rows * .55 && score > rows * 2 && score > bestScore) {
        bestScore = score;
        best = { value: first + x, score, lean };
      }
    }
  }
  return best;
}

// Compare interior ridges on both axes after paper-edge deskew. A crease
// must cross most of the sheet and clearly outweigh perpendicular evidence.
export function scanCrease(pixels: Pixels) {
  function candidate(horizontal: boolean) {
    const across = horizontal ? pixels.height : pixels.width;
    const along = (horizontal ? pixels.width : pixels.height) - 1;
    const line = creaseNear(pixels, horizontal, 0, along, across / 2, across * .42, true);
    if (!line) return null;
    const angle = Math.atan2(2 * line.lean, along * .88) * 180 / Math.PI;
    return { quarter: horizontal ? 90 : 0, tilt: horizontal ? angle : -angle, score: line.score };
  }
  const vertical = candidate(false), horizontal = candidate(true);
  if (!vertical) return horizontal;
  if (!horizontal) return vertical;
  const [best, other] = vertical.score >= horizontal.score ? [vertical, horizontal] : [horizontal, vertical];
  return best.score >= other.score * 1.6 ? best : null;
}

// Return shared boundaries on a level spread. Where there is no ridge,
// keep the estimated division for manual review instead of snapping to ink.
export function spreadBoundaries(pixels: Pixels, count: number,
  hints = Array.from({ length: count + 1 }, (_, i) => i / count), requireCreases = false) {
  const edges = [0];
  for (let index = 1; index < count; index++) {
    const hint = hints[index] * pixels.width;
    const span = pixels.width * Math.min(hints[index] - hints[index - 1], hints[index + 1] - hints[index]);
    const crease = creaseNear(pixels, false, 0, pixels.height - 1, hint, span * .35);
    if (!crease && requireCreases) return [];
    edges.push((crease?.value ?? hint) / pixels.width);
  }
  return [...edges, 1];
}

// A tucked panel can expose a clean paper edge over a different printed face.
// A solid color step has the same direction along most of its height and lasts
// past both flanks. A thin printed gutter returns to the original color.
function materialEdge(pixels: Pixels, hint: number, radius: number) {
  const { width, height, data } = pixels;
  const flank = Math.max(2, Math.round(width / 240)), rows = 48;
  const start = Math.max(flank * 3, Math.ceil(hint - radius));
  const end = Math.min(width - 1 - flank * 3, Math.floor(hint + radius));
  const length = end - start + 1;
  if (length < 1) return null;
  const contrasts = new Float32Array(rows * length);
  for (let r = 0; r < rows; r++) {
    const y = Math.round((height - 1) * (.02 + .96 * r / (rows - 1)));
    for (let x = start; x <= end; x++) {
      const offset = (y * width + x) * 4;
      let difference = 0, variation = 0, centerGradient = 0;
      for (let c = 0; c < 3; c++) {
        const a = data[offset - flank * 4 + c], b = data[offset + flank * 4 + c];
        const outerA = data[offset - flank * 12 + c], outerB = data[offset + flank * 12 + c];
        difference += (b - a) / 3;
        centerGradient += (data[offset + 4 + c] - data[offset - 4 + c]) / 3;
        variation += (Math.abs(a - outerA) + Math.abs(b - outerB)) / 3;
      }
      if (Math.abs(difference) >= 12 && variation <= Math.abs(difference) * .7) {
        // Across a hard step several columns have identical flank contrast.
        // Weight its central gradient so the cut lands on the transition.
        const center = Math.max(0, Math.min(1, centerGradient / difference));
        contrasts[r * length + x - start] = Math.sign(difference) * Math.min(65, Math.abs(difference)) * (1 + center);
      }
    }
  }
  let bestScore = 0, best: number | null = null;
  // The crease can lean relative to the outside edges after paper deskew.
  const leanRange = Math.ceil(height * .012);
  for (let x = 0; x < length; x++) {
    for (let lean = -leanRange; lean <= leanRange; lean++) {
      let direction = 0, score = 0;
      for (let r = 0; r < rows; r++) {
        const column = x + Math.round((2 * r / (rows - 1) - 1) * lean);
        if (column < 0 || column >= length) continue;
        const contrast = contrasts[r * length + column];
        direction += Math.sign(contrast);
        score += contrast;
      }
      if (Math.abs(direction) < rows * .70) continue;
      score = Math.abs(score) * (1 - .2 * Math.abs(start + x - hint) / radius);
      if (score > bestScore) { bestScore = score; best = start + x; }
    }
  }
  return best;
}

// At scan resolution, individual halftone dots can be stronger than the
// crease shadow. Average adjacent pixels before comparing the two flanks.
function halfSize(pixels: Pixels) {
  const width = Math.floor(pixels.width / 2), height = Math.floor(pixels.height / 2);
  const data = new Uint8ClampedArray(width * height * 4);
  const stride = pixels.width * 4;
  for (let y = 0; y < height; y++) {
    let input = y * 2 * stride, output = y * width * 4;
    for (let x = 0; x < width; x++, input += 8, output += 4) {
      for (let channel = 0; channel < 3; channel++) {
        const i = input + channel;
        data[output + channel] = (pixels.data[i] + pixels.data[i + 4] +
          pixels.data[i + stride] + pixels.data[i + stride + 4]) / 4;
      }
    }
  }
  return { width, height, data };
}

// Coordinates and widths are in the same upright paper buffer. A clipped end
// may contain part of an unassigned neighboring face. Anchor the requested run
// at the observed outer edge, and keep those extra pixels outside its crops.
export function spreadFaceBoundaries(pixels: Pixels, expectedWidths: number[], clipped: 'left' | 'right' | null): number[] {
  if (Math.max(pixels.width, pixels.height) > 1000 && Math.min(pixels.width, pixels.height) >= 128) {
    const filtered = halfSize(pixels);
    return spreadFaceBoundaries(filtered, expectedWidths.map(w => w * filtered.width / pixels.width), clipped);
  }
  const { width, height } = pixels;
  if (!expectedWidths.length || !width || !height || expectedWidths.some(w => !Number.isFinite(w) || w <= 0)) return [];
  const total = expectedWidths.reduce((sum, w) => sum + w, 0);
  const cuts = [0];
  for (const w of expectedWidths) cuts.push(cuts[cuts.length - 1] + w);
  // A complete sheet may have unequal widths and only historical hints.
  if (!clipped) {
    const hints = cuts.map(x => x / total);
    const edges = spreadBoundaries(pixels, expectedWidths.length, hints);
    for (let i = 1; i < edges.length - 1; i++) {
      if (Math.abs(edges[i] - hints[i]) * width >= 1) continue;
      const pitch = Math.min(expectedWidths[i-1], expectedWidths[i]) * width / total;
      const material = materialEdge(pixels, hints[i] * width, Math.max(4, pitch * .08));
      if (material !== null) edges[i] = material / width;
    }
    return edges;
  }
  if (total > width + .5) return [];

  const offset = clipped === 'left' ? width - total : 0;
  const edges = cuts.map((cut, i) => {
    if (i === 0 && clipped === 'right') return 0;
    if (i === expectedWidths.length && clipped === 'left') return 1;
    const before = expectedWidths[Math.max(0, i - 1)];
    const after = expectedWidths[Math.min(i, expectedWidths.length - 1)];
    const pitch = Math.min(before, after);
    const hint = cut + offset;
    // Widths measured on the opposite face generally predict the fold more
    // accurately than a nearby high-contrast printed gutter.
    const fold = creaseNear(pixels, false, 0, height - 1, hint, Math.max(3, pitch * .035));
    // A tucked flap can be narrower than the first width estimate. Its
    // exposed material edge identifies where that face actually starts.
    const paper = expectedWidths.length === 1 ? materialEdge(pixels, hint, Math.max(4, pitch * .10)) : null;
    return Math.max(0, Math.min(width, paper ?? fold?.value ?? hint)) / width;
  });
  return edges.every((v, i) => !i || v > edges[i - 1]) ? edges : [];
}

export function fitPanelAxis(pixels: Pixels, horizontal: boolean, start: number, end: number,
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
  const leftFold = creaseNear(pixels, horizontal, start, end, low, radius);
  const rightFold = creaseNear(pixels, horizontal, start, end, high, radius);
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
export function findStraddledFold(pixels: Pixels, top: number, bottom: number,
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
