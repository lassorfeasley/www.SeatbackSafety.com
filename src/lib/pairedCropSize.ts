import type { PanelSlot } from '../components/Wizard/types';
import type { CropRegion, ImageDimensions } from '../components/PanelCropper/types';

export function sameCropSize(a: ImageDimensions, b: ImageDimensions) {
  return a.width === b.width && a.height === b.height;
}

export function mismatchedPairs(slots: PanelSlot[]) {
  const backs = new Map(slots.filter(s => s.side === 'back').map(s => [s.panelIndex, s]));
  return slots.flatMap(front => {
    const back = backs.get(front.panelIndex);
    return front.side === 'front' && front.cropRegion && back?.cropRegion && !sameCropSize(front.cropRegion, back.cropRegion)
      ? [{ front, back }] : [];
  });
}

// Only accepted crops live in cropRegion. An incompatible detection is an
// unfilled face, including when restoring drafts written by older versions.
export function enforcePanelSizes(slots: PanelSlot[], previous: PanelSlot[] = []) {
  const conflicts = mismatchedPairs(slots);
  if (!conflicts.length) return slots;
  const rejected = new Set(conflicts.map(({ front, back }) => {
    // An already established face wins over an incoming detection. When a
    // legacy draft contains both, prefer a confirmed crop and then the front.
    if (previous.includes(front)) return back;
    if (previous.includes(back)) return front;
    return front.suggestion && !back.suggestion ? front : back;
  }));
  return slots.map(s => rejected.has(s) ? { ...s, sizeCandidate: s.cropRegion!,
    cropRegion: null, thumbnailUrl: null, widthPx: undefined, heightPx: undefined } : s);
}

export function panelSizeError(slots: PanelSlot[]) {
  const slot = slots.find(s => s.sizeCandidate) ?? mismatchedPairs(slots)[0]?.back;
  return slot ? `Place the ${slot.side} of panel ${slot.panelIndex + 1} at its locked size before saving.` : null;
}

// Keep shared fold lines fixed. Faces of a fold-out can have different widths.
export function matchCropSize(region: CropRegion, reference: ImageDimensions, image: ImageDimensions, rotation: number,
  neighbors: CropRegion[] = []) {
  const width = Math.round(reference.width), height = Math.round(reference.height);
  const dx = region.width - width, dy = region.height - height;
  const touches = (a: number, b: number) => Math.abs(a - b) <= 1;
  const vertical = neighbors.filter(n => Math.min(n.y+n.height, region.y+region.height) > Math.max(n.y, region.y));
  const horizontal = neighbors.filter(n => Math.min(n.x+n.width, region.x+region.width) > Math.max(n.x, region.x));
  const left = vertical.some(n => touches(n.x+n.width, region.x));
  const right = vertical.some(n => touches(n.x, region.x+region.width));
  const top = horizontal.some(n => touches(n.y+n.height, region.y));
  const bottom = horizontal.some(n => touches(n.y, region.y+region.height));
  if ((dx && left && right) || (dy && top && bottom)) return null;
  const angle = rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const w = Math.abs(c)*image.width + Math.abs(s)*image.height;
  const h = Math.abs(s)*image.width + Math.abs(c)*image.height;
  if (!(width > 0 && height > 0 && width <= Math.round(w) && height <= Math.round(h))) return null;
  const x = Math.round(region.x + (left ? 0 : right ? dx : dx/2));
  const y = Math.round(region.y + (top ? 0 : bottom ? dy : dy/2));
  for (const px of [x, x+width]) for (const py of [y, y+height]) {
    const u = (px-w/2)*c + (py-h/2)*s, v = -(px-w/2)*s + (py-h/2)*c;
    if (Math.abs(u) > image.width/2 + 1 || Math.abs(v) > image.height/2 + 1) return null;
  }
  return { ...region, x, y, width, height };
}

export function canAutoMatch(a: ImageDimensions, b: ImageDimensions) {
  // Small edge-detection differences are expected. Large changes may indicate
  // different scan resolutions, a missed fold or a quarter-turn error.
  return (['width', 'height'] as const).every(k => Math.abs(a[k]-b[k]) <= Math.max(1, Math.min(a[k],b[k]) * .03));
}
