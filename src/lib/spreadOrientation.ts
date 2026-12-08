type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>;

interface Thumbnail {
  width: number;
  height: number;
  rgb: Float32Array;
}

// Align the paper height between scans while preserving its aspect ratio.
// Area sampling suppresses halftone and JPEG noise at differing resolutions.
function thumbnail(image: Pixels, height: number): Thumbnail {
  const scale = image.height / height;
  const width = Math.round(image.width / scale);
  const rgb = new Float32Array(width * height * 3);
  const samples = Math.min(4, Math.ceil(scale));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const output = (y * width + x) * 3;
      for (let j = 0; j < samples; j++) {
        const row = Math.floor((y + (j + 0.5) / samples) * scale);
        for (let i = 0; i < samples; i++) {
          const col = Math.floor((x + (i + 0.5) / samples) * image.width / width);
          const input = (row * image.width + col) * 4;
          for (let c = 0; c < 3; c++) rgb[output + c] += image.data[input + c];
        }
      }
      for (let c = 0; c < 3; c++) rgb[output + c] /= samples * samples;
    }
  }
  return { width, height, rgb };
}

function halfTurn(image: Thumbnail): Thumbnail {
  const rgb = new Float32Array(image.rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const opposite = rgb.length - i - 3;
    for (let c = 0; c < 3; c++) rgb[i + c] = image.rgb[opposite + c];
  }
  return { ...image, rgb };
}

interface Match {
  dx: number;
  dy: number;
  width: number;
  score: number;
}

// Zero-mean normalized cross-correlation makes the match tolerate scanner
// exposure changes and color casts. Limit samples per offset on wide spreads.
function correlate(a: Thumbnail, b: Thumbnail, dx: number, dy: number, top: number, bottom: number) {
  const left = Math.max(0, -dx);
  const right = Math.min(a.width, b.width - dx);
  const stride = Math.max(1, Math.ceil((right - left) / 48));
  const sumA = [0, 0, 0], sumB = [0, 0, 0];
  let dot = 0, energyA = 0, energyB = 0, count = 0;
  for (let y = top; y < bottom; y += 3) {
    for (let x = left; x < right; x += stride) {
      const i = 3 * (y * a.width + x);
      const j = 3 * ((y + dy) * b.width + x + dx);
      for (let c = 0; c < 3; c++) {
        const p = a.rgb[i + c], q = b.rgb[j + c];
        sumA[c] += p;
        sumB[c] += q;
        energyA += p * p;
        energyB += q * q;
        dot += p * q;
      }
      count++;
    }
  }
  for (let c = 0; c < 3; c++) {
    energyA -= sumA[c] * sumA[c] / count;
    energyB -= sumB[c] * sumB[c] / count;
    dot -= sumA[c] * sumB[c] / count;
  }
  // Flat paper or a matching background tint cannot establish orientation.
  if (Math.min(energyA, energyB) <= count * 3 * 10 ** 2) return 0;
  return dot / Math.sqrt(energyA * energyB);
}

// Count edges across both rows and columns to exclude barcodes and dividers.
function detailedPatch(a: Thumbnail, left: number, right: number, top: number, bottom: number) {
  let vertical = 0, horizontal = 0, samples = 0;
  const row = a.width * 3;
  for (let y = top + 2; y < bottom - 2; y += 2) {
    for (let x = left + 2; x < right - 2; x += 2) {
      const i = 3 * (y * a.width + x);
      let dx = 0, dy = 0;
      for (let c = 0; c < 3; c++) {
        dx += Math.abs(a.rgb[i + c + 3] - a.rgb[i + c - 3]);
        dy += Math.abs(a.rgb[i + c + row] - a.rgb[i + c - row]);
      }
      if (dx > 36) horizontal++;
      if (dy > 36) vertical++;
      samples++;
    }
  }
  return Math.min(horizontal, vertical) >= Math.max(6, samples * 0.055);
}

function search(a: Thumbnail, b: Thumbnail) {
  const minWidth = Math.max(16, Math.ceil(Math.min(a.width, b.width) * 0.18));
  const margin = Math.max(4, Math.round(a.height * 0.04));
  const matches: Match[] = [];
  for (let dx = minWidth - a.width; dx <= b.width - minWidth; dx++) {
    const width = Math.min(a.width, b.width - dx) - Math.max(0, -dx);
    const match = { dx, dy: 0, score: 0, width };
    for (let dy = -2; dy <= 2; dy++) {
      const score = correlate(a, b, dx, dy, margin, a.height - margin);
      if (score > match.score) {
        match.score = score;
        match.dy = dy;
      }
    }
    matches.push(match);
  }
  matches.sort((p, q) => q.score - p.score);
  const peak = matches[0];
  if (!peak || peak.score < 0.72) return { score: peak?.score ?? 0, distinct: false };

  // Neighboring offsets describe the same overlap. A second peak elsewhere
  // indicates the illustrations repeat along the strip.
  const runner = matches.find(m => Math.abs(m.dx - peak.dx) > Math.max(4, peak.width * 0.10));
  if (runner && runner.score >= peak.score - 0.09) return { score: peak.score, distinct: false };

  // Require detail in several areas so a lone repeated title or logo cannot
  // establish a match between otherwise unrelated sides.
  const left = Math.max(0, -peak.dx);
  const step = (a.height - 2 * margin) / 3;
  let matchingBands = 0;
  for (let i = 0; i < 3; i++) {
    const top = margin + Math.round(step * i);
    const bottom = margin + Math.round(step * (i + 1));
    const score = correlate(a, b, peak.dx, peak.dy, top, bottom);
    if (score >= 0.65 && detailedPatch(a, left, left + peak.width, top, bottom)) matchingBands++;
  }
  return { score: peak.score, distinct: matchingBands >= 2 };
}

// Only compare scans of the same side with an established vertical axis.
// The returned half-turn is relative to the target's current paper buffer.
export function overlapHalfTurn(target: Pixels, peer: Pixels): 0 | 180 | null {
  const images = [target, peer];
  if (images.some(im => !im.width || !im.height || im.data.length !== im.width * im.height * 4)) return null;
  const aspect = Math.max(...images.map(im => im.width / im.height));
  const height = Math.min(96, target.height, peer.height, Math.floor(384 / aspect));
  if (height < 32) return null;

  const a = thumbnail(target, height), b = thumbnail(peer, height);
  if (Math.min(a.width, b.width) < 16) return null;
  const upright = search(a, b);
  const inverted = search(halfTurn(a), b);
  if (upright.distinct && upright.score > inverted.score + 0.17) return 0;
  if (inverted.distinct && inverted.score > upright.score + 0.17) return 180;
  return null;
}
