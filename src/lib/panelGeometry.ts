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
