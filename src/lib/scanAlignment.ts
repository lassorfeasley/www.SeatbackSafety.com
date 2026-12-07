import type { CropRegion } from '@/components/PanelCropper/types';

const radians = (degrees: number) => degrees * Math.PI / 180;

function median(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Trace the first sustained change from the scanner bed on each scanline.
// Fit long straight runs so rounded corners, wear and printed details have little influence.
function paperEdges({ width, height, data }: ImageData) {
  const edges: { vertical: boolean; reverse: boolean; angle: number; slope: number; intercept: number }[] = [];
  for (const vertical of [false, true]) {
    const across = vertical ? width : height, along = vertical ? height : width;
    for (const reverse of [false, true]) {
      const points: { u: number; v: number }[] = [];
      for (let n = 1; n < 100; n++) {
        const u = Math.floor(along * n / 100);
        const index = (v: number) => 4 * (vertical ? u * width + v : v * width + u);
        const background = index(reverse ? across - 2 : 1);
        let run = 0;
        for (let d = 4; d < across - 4; d++) {
          const v = reverse ? across - 1 - d : d, i = index(v);
          const change = Math.max(Math.abs(data[i] - data[background]),
            Math.abs(data[i + 1] - data[background + 1]), Math.abs(data[i + 2] - data[background + 2]));
          run = change > 48 ? run + 1 : 0;
          if (run === 4) { points.push({ u, v: v + (reverse ? 3 : -3) }); break; }
        }
      }
      let best: typeof points = [];
      for (let i = 0; i < points.length; i += 3) {
        for (let j = i + 1; j < points.length; j += 3) {
          const a = points[i], b = points[j];
          if (b.u - a.u < along * .22) continue;
          const slope = (b.v - a.v) / (b.u - a.u);
          if (Math.abs(slope) > .27) continue;
          const matches = points.filter(p => Math.abs(p.v - a.v - slope * (p.u - a.u)) <= 1.5);
          if (matches.length > best.length) best = matches;
        }
      }
      if (best.length < Math.max(24, points.length * .48)) continue;
      const mean = best.reduce((v, p) => v + p.u, 0) / best.length;
      const slope = best.reduce((v, p) => v + (p.u - mean) * p.v, 0) /
        best.reduce((v, p) => v + (p.u - mean) ** 2, 0);
      const intercept = best.reduce((sum, p) => sum + p.v - slope * p.u, 0) / best.length + (reverse ? 1 : 0);
      edges.push({ vertical, reverse, slope, intercept, angle: Math.atan(vertical ? -slope : slope) * 180 / Math.PI });
    }
  }
  return edges;
}

export function paperTilt(image: ImageData): number | null {
  return consensusTilt(paperEdges(image));
}

function consensusTilt(edges: ReturnType<typeof paperEdges>) {
  const estimates = edges.map(edge => edge.angle);
  const consensus = estimates.map(angle => estimates.filter(other => Math.abs(angle - other) < .45))
    .sort((a, b) => b.length - a.length)[0];
  return consensus && consensus.length >= 2 && consensus.length > estimates.length / 2 ? median(consensus) : null;
}

// Locate the physical sheet in the original scan, before rotation adds empty margins.
export function paperCorners(image: ImageData) {
  return cornersFromEdges(paperEdges(image), image.width, image.height);
}

function cornersFromEdges(edges: ReturnType<typeof paperEdges>, width: number, height: number) {
  if (edges.length !== 4) return null;
  const angles = edges.map(edge => edge.angle);
  if (Math.max(...angles) - Math.min(...angles) > 1) return null;
  const [top, bottom, left, right] = edges;
  function intersect(horizontal: typeof top, vertical: typeof left) {
    const y = (horizontal.intercept + horizontal.slope * vertical.intercept) /
      (1 - horizontal.slope * vertical.slope);
    const x = vertical.intercept + vertical.slope * y;
    return [1000 * x / width, 1000 * y / height];
  }
  const corners = [intersect(top, left), intersect(top, right), intersect(bottom, right), intersect(bottom, left)];
  if (corners.some(point => point.some(value => value < 0 || value > 1000)) ||
      corners[1][0] - corners[0][0] < 200 || corners[3][1] - corners[0][1] < 200) return null;
  return corners;
}

const outlines = new WeakMap<HTMLImageElement, ReturnType<typeof measureOutline>>();

function measureOutline(image: HTMLImageElement) {
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const edges = paperEdges(pixels);
  // A printed rule on a marginless scan briefly differs from the bed, then
  // returns to the same paper color. Sample beyond the rule to reject it.
  const outerEdges = edges.filter(edge => {
    const across = edge.vertical ? canvas.width : canvas.height;
    const along = edge.vertical ? canvas.height : canvas.width;
    let supported = 0;
    for (let n = 1; n < 50; n++) {
      const u = Math.floor(along * n / 50);
      const boundary = edge.slope * u + edge.intercept;
      const offset = (v: number) => 4 * (edge.vertical ? u * canvas.width + v : v * canvas.width + u);
      const background = offset(edge.reverse ? across - 2 : 1);
      let sustained = 0;
      for (const fraction of [.012, .025, .04]) {
        const v = Math.round(boundary + (edge.reverse ? -1 : 1) * Math.max(6, fraction * across));
        if (v < 0 || v >= across) continue;
        const point = offset(v);
        if ([0, 1, 2].some(c => Math.abs(pixels.data[point + c] - pixels.data[background + c]) > 42)) sustained++;
      }
      if (sustained >= 2) supported++;
    }
    return supported >= 12;
  });
  return { outerEdges, tilt: consensusTilt(outerEdges), width: canvas.width, height: canvas.height, corners: cornersFromEdges(outerEdges, canvas.width, canvas.height) };
}

function scanOutline(image: HTMLImageElement) {
  let outline = outlines.get(image);
  if (!outline) {
    outline = measureOutline(image);
    outlines.set(image, outline);
  }
  return outline;
}

export function scanPaperTilt(image: HTMLImageElement) {
  return scanOutline(image).tilt;
}

export function scanPaperCorners(image: HTMLImageElement) {
  return scanOutline(image).corners;
}

// Read just the requested side, even if another edge is flush with the bed.
// Project it into the displayed scan so quarter turns and deskew keep the same visual left/right.
export function outerScanEdge(image: HTMLImageElement, rotation: number, side: 'left' | 'right', centerY: number) {
  const { width, height, outerEdges } = scanOutline(image);
  const angle = radians(rotation), c = Math.cos(angle), s = Math.sin(angle);
  const vertical = Math.abs(c) >= Math.abs(s);
  const reverse = (side === 'right') === ((vertical ? c : -s) > 0);
  const edge = outerEdges.find(e => e.vertical === vertical && e.reverse === reverse);
  const across = vertical ? width : height, along = vertical ? height : width;
  const points = [0, along].map(u => {
    const v = edge ? edge.intercept + edge.slope * u : reverse ? across : 0;
    const x = ((vertical ? v : u) / width - .5) * image.width;
    const y = ((vertical ? u : v) / height - .5) * image.height;
    return { x: c * x - s * y, y: s * x + c * y };
  });
  const [a, b] = points;
  if (Math.abs(b.x - a.x) > Math.abs(b.y - a.y) * .04) return null;
  const fullWidth = Math.abs(c) * image.width + Math.abs(s) * image.height;
  const fullHeight = Math.abs(s) * image.width + Math.abs(c) * image.height;
  return { x: fullWidth / 2 + a.x + (centerY - fullHeight / 2 - a.y) * (b.x - a.x) / (b.y - a.y),
    detected: !!edge };
}

// Map the crop's center between the two rotated scanner coordinate systems.
export function rotateCrop(region: CropRegion, image: {width: number; height: number}, from: number, to: number,
  lockedWidth: number | null, lockedHeight: number | null): CropRegion {
  const bounds = (angle: number) => {
    const c = Math.abs(Math.cos(radians(angle))), s = Math.abs(Math.sin(radians(angle)));
    return { w: image.width * c + image.height * s, h: image.width * s + image.height * c };
  };
  const before = bounds(from), after = bounds(to), delta = radians(to - from);
  const cx = region.x + region.width / 2 - before.w / 2, cy = region.y + region.height / 2 - before.h / 2;
  const swap = Math.abs(Math.round((to - from) / 90)) % 2 === 1;
  const width = lockedWidth ?? (swap ? region.height : region.width);
  const height = lockedHeight ?? (swap ? region.width : region.height);
  if (width > Math.ceil(after.w) || height > Math.ceil(after.h)) throw new Error('The crop dimensions do not fit this orientation. Redraw the crop first.');
  return { ...region, width, height,
    x: Math.max(0, Math.min(Math.floor(after.w - width), Math.round(after.w / 2 + cx * Math.cos(delta) - cy * Math.sin(delta) - width / 2))),
    y: Math.max(0, Math.min(Math.floor(after.h - height), Math.round(after.h / 2 + cx * Math.sin(delta) + cy * Math.cos(delta) - height / 2))) };
}
