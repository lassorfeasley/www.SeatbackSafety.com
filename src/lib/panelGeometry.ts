// Convert upright-ordered corners from a scan preview into the editor's
// full-resolution, rotated bounding-box coordinate system.
export function panelGeometry(corners: unknown, width: number, height: number, baseRotation = 0) {
  if (!Array.isArray(corners) || corners.length !== 4 || corners.some(point =>
    !Array.isArray(point) || point.length !== 2 ||
    point.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000))) return null;
  const base = baseRotation * Math.PI / 180;
  const bounds = (angle: number) => ({
    w: Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height,
    h: Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height,
  });
  const preview = bounds(base);
  const points = corners.map(([x, y]) => ({ x: x * preview.w / 1000, y: y * preview.h / 1000 }));
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    if ((b.x-a.x)*(c.y-b.y) - (b.y-a.y)*(c.x-b.x) <= 0) return null;
  }
  const [tl, tr, br, bl] = points;
  const correction = -Math.atan2(tr.y - tl.y + br.y - bl.y, tr.x - tl.x + br.x - bl.x);
  const total = base + correction;
  const rotated = bounds(total);
  const aligned = points.map(p => {
    const x = p.x - preview.w / 2, y = p.y - preview.h / 2;
    return { x: rotated.w / 2 + x * Math.cos(correction) - y * Math.sin(correction),
      y: rotated.h / 2 + x * Math.sin(correction) + y * Math.cos(correction) };
  });
  const xs = aligned.map(p => p.x), ys = aligned.map(p => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs) + 1e-7));
  const y = Math.max(0, Math.floor(Math.min(...ys) + 1e-7));
  const right = Math.round(Math.min(rotated.w, Math.max(...xs)));
  const bottom = Math.round(Math.min(rotated.h, Math.max(...ys)));
  if (right - x < 2 || bottom - y < 2) return null;
  return { rotation: total * 180 / Math.PI, x, y, width: right - x, height: bottom - y };
}

type Box = { x: number; y: number; width: number; height: number };

export function guidedSnapRegion<T extends Box>(data: { bounds?: unknown; uncertain?: unknown } | null,
  region: T, detail: Box, full: Box, width: number | null, height: number | null) {
  const box = data?.bounds;
  if (data?.uncertain !== false || !Array.isArray(box) || box.length !== 4 ||
      !box.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1000)) return null;
  const left = detail.x + box[0] * detail.width / 1000, top = detail.y + box[1] * detail.height / 1000;
  const w = (box[2] - box[0]) * detail.width / 1000, h = (box[3] - box[1]) * detail.height / 1000;
  // A snap refines the indicated face. Discard jumps to another panel or
  // proposals inconsistent with a dimension measured on the opposite face.
  if (w < Math.max(2, region.width * .5) || h < Math.max(2, region.height * .5) || Math.abs(left + w/2 - region.x - region.width/2) > region.width * .4 ||
      Math.abs(top + h/2 - region.y - region.height/2) > region.height * .4 ||
      (width !== null && Math.abs(w - width) > width * .12) ||
      (height !== null && Math.abs(h - height) > height * .12)) return null;
  const fittedWidth = width ?? Math.round(w), fittedHeight = height ?? Math.round(h);
  if (fittedWidth > Math.round(full.width) || fittedHeight > Math.round(full.height)) return null;
  return { ...region, width: fittedWidth, height: fittedHeight,
    x: Math.max(0, Math.min(Math.round(full.width) - fittedWidth, Math.round(left + (w - fittedWidth)/2))),
    y: Math.max(0, Math.min(Math.round(full.height) - fittedHeight, Math.round(top + (h - fittedHeight)/2))) };
}
