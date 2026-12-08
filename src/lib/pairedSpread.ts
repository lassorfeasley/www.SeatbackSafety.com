import type { CropRegion, ImageDimensions } from '../components/PanelCropper/types';
import type { PanelSlot } from '../components/Wizard/types';

type Face = { slot: PanelSlot; rect: CropRegion; fixed: boolean };
type Strip = { id: string; faces: Face[]; source: ImageDimensions; bounded: boolean; exterior?: 'left' | 'right' };

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const close = (a: number, b: number, fraction: number) => Math.abs(a - b) <= Math.max(2, Math.min(a, b) * fraction);
const exactRectangle = (a: CropRegion, b: CropRegion) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

function coherent(strip: Strip) {
  const { faces, source } = strip;
  const first = faces[0];
  const step = faces.length > 1 ? faces[1].slot.panelIndex - first.slot.panelIndex : 1;
  return source.width > 0 && source.height > 0 && Math.abs(step) === 1 && faces.every(({ slot, rect }, i) => {
    const previous = faces[i - 1];
    return [rect.x, rect.y, rect.width, rect.height, slot.rotation].every(Number.isFinite) &&
      rect.width > 0 && rect.height > 0 && Math.abs(slot.rotation - first.slot.rotation) < 0.01 &&
      slot.panelIndex === first.slot.panelIndex + i * step &&
      Math.abs(rect.y - first.rect.y) <= Math.max(2, first.rect.height * .025) &&
      close(rect.height, first.rect.height, .04) &&
      (!previous || Math.abs(rect.x - previous.rect.x - previous.rect.width) <= Math.max(2, rect.width * .04));
  });
}

function commonHeight(strips: Strip[]) {
  const faces = strips.flatMap(strip => strip.faces);
  const locked = faces.filter(face => face.fixed).map(face => face.rect.height);
  if (locked.some(value => value !== locked[0])) return null;
  const bounded = strips.filter(strip => strip.bounded);
  const measured = (bounded.length ? bounded : strips).map(strip => mean(strip.faces.map(f => f.rect.height)));
  const height = locked[0] ?? Math.round(mean(measured));
  return faces.every(f => close(f.rect.height, height, .08)) ? height : null;
}

// Each observation is a panel width or the sum of the widths across a source.
// A complete paper span is stronger evidence than a printed interior line.
function panelWidths(strips: Strip[]) {
  const panels = [...new Set(strips.flatMap(strip => strip.faces.map(face => face.slot.panelIndex)))].sort((a,b) => a-b);
  const widths = new Map<number, number>();
  for (const panel of panels) {
    const sources = strips.filter(strip => strip.faces.some(face => face.slot.panelIndex === panel));
    const bounded = sources.filter(strip => strip.bounded);
    const faces = sources.map(strip => strip.faces.find(face => face.slot.panelIndex === panel)!);
    const locked = faces.filter(f => f.fixed).map(f => f.rect.width);
    if (locked.some(value => value !== locked[0])) return null;
    if (locked.length) widths.set(panel, locked[0]);
    else if (bounded.length === 1) widths.set(panel, bounded[0].faces.find(f => f.slot.panelIndex === panel)!.rect.width);
  }

  const free = panels.filter(panel => !widths.has(panel));
  const n = free.length;
  const matrix = Array.from({ length: n }, () => new Float64Array(n + 1));
  function observe(indices: number[], length: number, weight: number) {
    const remainder = length - indices.reduce((sum, i) => sum + (widths.get(i) ?? 0), 0);
    const variables = indices.map(i => free.indexOf(i)).filter(i => i >= 0);
    for (const row of variables) {
      for (const col of variables) matrix[row][col] += weight;
      matrix[row][n] += weight * remainder;
    }
  }
  for (const strip of strips) {
    const weight = strip.bounded ? 5 : 1;
    for (const { slot, rect } of strip.faces) observe([slot.panelIndex], rect.width, weight);
    const first = strip.faces[0].rect, last = strip.faces[strip.faces.length - 1].rect;
    observe(strip.faces.map(f => f.slot.panelIndex), last.x + last.width - first.x, 6 * weight);
  }
  // Positive definite: every free width has at least one direct measurement.
  for (let col = 0; col < n; col++) {
    for (let row = col + 1; row < n; row++) {
      const ratio = matrix[row][col] / matrix[col][col];
      for (let k = col; k <= n; k++) matrix[row][k] -= ratio * matrix[col][k];
    }
  }
  for (let row = n - 1; row >= 0; row--) {
    let value = matrix[row][n];
    for (let col = row + 1; col < n; col++) value -= matrix[row][col] * widths.get(free[col])!;
    widths.set(free[row], value / matrix[row][row]);
  }
  // Round cumulative fold positions to avoid a pixel of drift for each panel.
  let edge = 0;
  for (const panel of panels) {
    const end = edge + widths.get(panel)!;
    widths.set(panel, Math.round(end) - Math.round(edge));
    edge = end;
  }
  return widths;
}

function placeStrip(strip: Strip, widths: Map<number, number>, height: number) {
  const { faces, source, exterior } = strip;
  const first = faces[0].rect, last = faces[faces.length - 1].rect;
  const offsets = [0];
  for (const { slot, rect } of faces) {
    const width = widths.get(slot.panelIndex)!;
    if (!close(rect.width, width, .16)) return null;
    offsets.push(offsets[offsets.length - 1] + width);
  }
  const width = offsets[offsets.length - 1];
  if (!close(last.x + last.width - first.x, width, strip.bounded ? .035 : .10)) return null;
  const locked = faces.flatMap((f, i) => f.fixed ? [{ x: f.rect.x - offsets[i], y: f.rect.y }] : []);
  if (locked.some(origin => origin.x !== locked[0].x || origin.y !== locked[0].y)) return null;
  const left = first.x, right = last.x + last.width - width;
  let x = locked[0]?.x ?? Math.round(exterior === 'left' ? left : exterior === 'right' ? right : (left + right) / 2);
  let y = locked[0]?.y ?? Math.round(mean(faces.map(f => f.rect.y + f.rect.height / 2)) - height / 2);

  // Translate the complete strip into the actual image, including deskew.
  // Clamping individual faces would open gaps or introduce overlaps at folds.
  const radians = faces[0].slot.rotation * Math.PI / 180;
  const c = Math.cos(radians), s = Math.sin(radians);
  const limitU = (source.width - Math.abs(c) * width - Math.abs(s) * height) / 2;
  const limitV = (source.height - Math.abs(s) * width - Math.abs(c) * height) / 2;
  if (limitU < -1 || limitV < -1) return null;
  const cx = x + width/2 - (Math.abs(c)*source.width + Math.abs(s)*source.height)/2;
  const cy = y + height/2 - (Math.abs(s)*source.width + Math.abs(c)*source.height)/2;
  const u = cx*c + cy*s, v = -cx*s + cy*c;
  const excess = (value: number, limit: number) => Math.sign(value) * Math.max(0, Math.abs(value) - Math.max(0,limit));
  const du = excess(u, limitU), dv = excess(v, limitV);
  if (Math.max(Math.abs(du), Math.abs(dv)) > 1) {
    if (locked.length || Math.hypot(du,dv) > .025 * height) return null;
    const adjustedX = Math.round(x - c*du + s*dv);
    if (exterior && Math.abs(adjustedX - x) > 1) return null;
    x = adjustedX;
    y = Math.round(y - s*du - c*dv);
  }

  const result = new Map<PanelSlot, CropRegion>();
  for (const [i, { slot, rect, fixed }] of faces.entries()) {
    const region = { ...rect, x: x + offsets[i], y, width: offsets[i+1] - offsets[i], height };
    if (fixed && !exactRectangle(region, rect)) return null;
    if (!slot.cropRegion || !exactRectangle(region, rect)) result.set(slot, region);
  }
  return result;
}

function solveComponent(strips: Strip[]) {
  if (!strips.every(coherent)) return null;
  const height = commonHeight(strips), widths = panelWidths(strips);
  if (!height || !widths) return null;
  const placements: Map<PanelSlot, CropRegion>[] = [];
  for (const strip of strips) {
    const placed = placeStrip(strip, widths, height);
    if (!placed) return null;
    placements.push(placed);
  }
  return placements;
}

// Solve connected scans together, even when each side was captured in different
// batches of panels. The caller publishes a component's revisions atomically.
export function reconcileSpreadGeometry(slots: PanelSlot[], dimensions: ReadonlyMap<string, ImageDimensions>,
  boundedSources?: ReadonlySet<string>, visiblePaperEdge?: ReadonlyMap<string, 'left' | 'right'>, rejected?: Set<PanelSlot>) {
  const byImage = new Map<string, Face[]>();
  for (const slot of slots) {
    const rect = slot.cropRegion ?? slot.sizeCandidate;
    if (!rect || !slot.imageId) continue;
    const face = { slot, rect, fixed: !slot.suggestion };
    const group = byImage.get(slot.imageId);
    if (group) group.push(face);
    else byImage.set(slot.imageId, [face]);
  }
  const remaining = new Set<Strip>();
  for (const [id, faces] of byImage) {
    faces.sort((a,b) => a.rect.x - b.rect.x);
    remaining.add({ id, faces, source: dimensions.get(id) ?? { width: 0, height: 0 },
      bounded: boundedSources?.has(id) ?? false, exterior: visiblePaperEdge?.get(id) });
  }
  const result = new Map<PanelSlot, CropRegion>();
  for (const start of remaining) {
    const strips = [start];
    remaining.delete(start);
    // A shared physical panel connects two sources regardless of displayed order.
    for (const strip of strips) {
      for (const other of remaining) {
        if (strip.faces.some(a => other.faces.some(b => a.slot.panelIndex === b.slot.panelIndex))) {
          remaining.delete(other);
          strips.push(other);
        }
      }
    }
    // A lone scan or a pair of single-face scans has no shared fold to solve.
    if (strips.length < 2 || !strips.some(strip => strip.faces.length > 1)) continue;
    const placements = solveComponent(strips);
    if (!placements) {
      // Report the entire component by input identity, including any immutable
      // anchors. The caller can keep those while withholding automatic crops.
      if (rejected) for (const strip of strips) for (const { slot } of strip.faces) rejected.add(slot);
      continue;
    }
    for (const placement of placements) for (const [slot, region] of placement) result.set(slot, region);
  }
  return result;
}
