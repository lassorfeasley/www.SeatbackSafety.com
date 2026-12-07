import type { CropRegion } from '@/components/PanelCropper/types';
import { findStraddledFold, fitPanelAxis } from './panelEdges';
import { panelGeometry } from './panelGeometry';
import { outerScanEdge, scanPaperCorners } from './scanAlignment';

function bounds(width: number, height: number, rotation: number) {
  const a = rotation * Math.PI / 180;
  return { width: Math.abs(Math.cos(a)) * width + Math.abs(Math.sin(a)) * height,
    height: Math.abs(Math.sin(a)) * width + Math.abs(Math.cos(a)) * height };
}

// Express the sheet outline in the same rotated coordinates as the crop.
function sheetBounds(img: HTMLImageElement, rotation: number) {
  const corners = scanPaperCorners(img);
  if (!corners) return null;
  const full = bounds(img.width, img.height, rotation);
  const angle = rotation * Math.PI / 180;
  const points = corners.map(([u, v]) => {
    const x = (u / 1000 - .5) * img.width, y = (v / 1000 - .5) * img.height;
    return { x: full.width / 2 + x * Math.cos(angle) - y * Math.sin(angle),
      y: full.height / 2 + x * Math.sin(angle) + y * Math.cos(angle) };
  });
  // A rectangular crop can follow the outline only after the paper is level.
  if (points.some((p, i) => {
    const next = points[(i + 1) % 4];
    const dx = Math.abs(p.x - next.x), dy = Math.abs(p.y - next.y);
    return Math.min(dx, dy) > .02 * Math.max(dx, dy);
  })) return null;
  return { left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
    top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)) };
}

function anchorPaperEdges(fit: ReturnType<typeof fitPanelAxis>, low: number, high: number,
  paperLow: number, paperHigh: number, lock: number | null) {
  const radius = (high - low) * .13;
  const useLow = Math.abs(low - paperLow) <= radius;
  const useHigh = Math.abs(high - paperHigh) <= radius;
  if (!useLow && !useHigh) return false;
  if (lock !== null) {
    const center = useLow && useHigh ? (paperLow + paperHigh) / 2 : useLow ? paperLow + lock / 2 : paperHigh - lock / 2;
    fit.low = center - lock / 2;
    fit.high = fit.low + lock;
  } else {
    if (useLow) fit.low = paperLow;
    if (useHigh) fit.high = paperHigh;
  }
  fit.found = Math.max(1, fit.found);
  return true;
}

export function snapPanel(img: HTMLImageElement, region: CropRegion, rotation: number,
  locks: {width: number | null; height: number | null}, outerSide: 'left' | 'right' | null) {
  const full = bounds(img.width, img.height, rotation);
  const candidate = outerSide && outerScanEdge(img, rotation, outerSide, region.y + region.height / 2);
  const hint = outerSide === 'left' ? region.x : region.x + region.width;
  const edge = candidate && Math.abs(candidate.x - hint) <= region.width * .4 ? candidate : null;
  if (edge && outerSide) {
    const span = locks.width ?? region.width;
    const anchored = outerSide === 'left' ? edge.x : edge.x - span;
    // Keep the user's approximate inner fold if it is already nearby.
    const retainInner = locks.width === null && Math.abs(anchored - region.x) < span * .4;
    const low = outerSide === 'left' || !retainInner ? anchored : region.x;
    const high = outerSide === 'right' || !retainInner ? anchored + span : region.x + span;
    region = { ...region, x: low, width: high - low };
  }
  // Include enough neighboring paper to recover a panel shifted across a fold.
  const paddingX = region.width * (locks.width !== null ? .65 : .18);
  const paddingY = region.height * (locks.height !== null ? .55 : .18);
  const x = Math.max(0, region.x - paddingX), y = Math.max(0, region.y - paddingY);
  const w = Math.min(full.width, region.x + region.width + paddingX) - x;
  const h = Math.min(full.height, region.y + region.height + paddingY) - y;
  if (w < 4 || h < 4) throw new Error('Place the selection inside the scan.');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1200 / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const sx = canvas.width / w, sy = canvas.height / h;
  ctx.scale(sx, sy);
  ctx.translate(full.width / 2 - x, full.height / 2 - y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  const left = Math.max(0, (region.x - x) * sx), top = Math.max(0, (region.y - y) * sy);
  const right = Math.min(canvas.width - 1, (region.x + region.width - x) * sx);
  const bottom = Math.min(canvas.height - 1, (region.y + region.height - y) * sy);
  if (right - left < 4 || bottom - top < 4) throw new Error('Draw a larger selection.');
  let alignmentMessage = '';
  let foldInScan: number | null = null;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const lockedWidth = locks.width === null ? null : locks.width * sx;
  const lockedHeight = locks.height === null ? null : locks.height * sy;
  const rx = Math.max(3, (right - left) * (lockedWidth === null ? .13 : .36));
  const ry = Math.max(3, (bottom - top) * (lockedHeight === null ? .13 : .36));
  const fit = {
    x: fitPanelAxis(pixels, false, top, bottom, left, right, lockedWidth, rx),
    y: fitPanelAxis(pixels, true, left, right, top, bottom, lockedHeight, ry),
  };
  const paper = sheetBounds(img, rotation);
  let anchoredX = false;
  if (paper) {
    anchoredX = anchorPaperEdges(fit.x, left, right, (paper.left - x) * sx, (paper.right - x) * sx, lockedWidth);
    anchorPaperEdges(fit.y, top, bottom, (paper.top - y) * sy, (paper.bottom - y) * sy, lockedHeight);
    if (anchoredX && locks.width !== null) alignmentMessage = 'Aligned to the outer paper edge using the locked panel width. Check the fold before saving.';
  }
  if (edge && outerSide) {
    const position = (edge.x - x) * sx;
    if (outerSide === 'left') {
      fit.x.low = position;
      if (lockedWidth !== null) fit.x.high = position + lockedWidth;
    } else {
      fit.x.high = position;
      if (lockedWidth !== null) fit.x.low = position - lockedWidth;
    }
    anchoredX = true;
    fit.x.found = Math.max(1, fit.x.found);
    alignmentMessage = `Aligned to the ${outerSide} ${edge.detected ? 'paper' : 'scan'} edge. Check the inner fold before saving.`;
  }
  const edges = fit.x.found + fit.y.found;
  if (!anchoredX && locks.width !== null) {
    const fold = findStraddledFold(pixels, top, bottom, left, right, locks.width * sx);
    if (fold !== null) foldInScan = x + fold / sx;
  }
  if (!edges && foldInScan === null) throw new Error('No clear edges nearby. Move the box closer to the paper edge or fold.');
  if (!fit.x.found) alignmentMessage = 'Found the vertical position only. Place a side of the box closer to a fold.';
  else if (!fit.y.found && !alignmentMessage) alignmentMessage = 'Found the horizontal position only. Place the top or bottom closer to an edge.';
  const corners = [[fit.x.low, fit.y.low], [fit.x.high, fit.y.low],
    [fit.x.high, fit.y.high], [fit.x.low, fit.y.high]];
  const normalized = corners.map(([u,v]) => [Math.max(0, Math.min(1000, (x + u / sx) / full.width * 1000)),
    Math.max(0, Math.min(1000, (y + v / sy) / full.height * 1000))]);
  const geometry = panelGeometry(normalized, img.width, img.height, rotation);
  if (!geometry) throw new Error('Could not fit a crop to this area.');
  const size = bounds(img.width, img.height, geometry.rotation);
  const width = locks.width ?? geometry.width, height = locks.height ?? geometry.height;
  if (width > Math.ceil(size.width) || height > Math.ceil(size.height)) throw new Error('Locked panel dimensions do not fit this orientation.');
  const adjusted = { ...region, width, height,
    x: Math.max(0, Math.min(Math.floor(size.width - width), Math.round(geometry.x + (geometry.width - width) / 2))),
    y: Math.max(0, Math.min(Math.floor(size.height - height), Math.round(geometry.y + (geometry.height - height) / 2))) };
  const foldX = foldInScan === null ? null : Math.round(foldInScan);
  const choices = foldX === null ? null : {
    left: { ...adjusted, x: foldX - width },
    right: { ...adjusted, x: foldX },
  };
  return { rotation: geometry.rotation, edges, region: adjusted, choices, alignmentMessage };
}
