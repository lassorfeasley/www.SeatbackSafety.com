import type { PanelSlot } from '@/components/Wizard/types';
import type { CropRegion } from '@/components/PanelCropper/types';
import { guidedSnapRegion } from './panelGeometry';
import { supabase } from './supabase';

type Rect = Pick<CropRegion, 'x' | 'y' | 'width' | 'height'>;
export interface PanelSnapContext {
  panelCount: number;
  isBooklet: boolean;
  isCover: boolean;
  face: Pick<PanelSlot, 'panelIndex' | 'side'>;
  slots: PanelSlot[];
  imageId: string;
  scanFaces: number[];
}

function rotatedFrame(img: HTMLImageElement, rotation: number): Rect {
  const angle = rotation * Math.PI / 180;
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  return { x: 0, y: 0, width: img.width * c + img.height * s, height: img.height * c + img.width * s };
}

function normalizedBox(rect: Rect, frame: Rect) {
  return [(rect.x - frame.x) / frame.width, (rect.y - frame.y) / frame.height,
    (rect.x + rect.width - frame.x) / frame.width, (rect.y + rect.height - frame.y) / frame.height]
    .map(n => Math.round(1000 * Math.max(0, Math.min(1, n))));
}

// Map saved corners from their own editor rotations into the overview.
function sameScanFaces(img: HTMLImageElement, rotation: number, full: Rect, ctx: PanelSnapContext) {
  return ctx.slots.flatMap(slot => {
    if (!slot.cropRegion || slot.imageId !== ctx.imageId ||
      (slot.side === ctx.face.side && slot.panelIndex === ctx.face.panelIndex)) return [];
    const r = slot.cropRegion;
    const frame = rotatedFrame(img, slot.rotation);
    const delta = (rotation - slot.rotation) * Math.PI / 180;
    const corners = [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]]
      .map(([u, v]) => {
        const x = u - frame.width / 2, y = v - frame.height / 2;
        const cx = .5 + (x * Math.cos(delta) - y * Math.sin(delta)) / full.width;
        const cy = .5 + (x * Math.sin(delta) + y * Math.cos(delta)) / full.height;
        return [cx, cy].map(n => Math.round(1000 * Math.max(0, Math.min(1, n))));
      });
    return [{ panel: slot.panelIndex + 1, side: slot.side, corners,
      readingRotation: Math.round(slot.rotation - rotation) % 360 }];
  });
}

// Amplify local luminance differences so scanner lighting and paper tint
// do not bury narrow shadows or highlights at a hinge.
function enhanceRelief(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const pixels = ctx.getImageData(0, 0, w, h);
  const sums = new Float64Array((w + 1) * (h + 1));
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 4;
      gray[i] = Math.round(.299 * pixels.data[p] + .587 * pixels.data[p + 1] + .114 * pixels.data[p + 2]);
      sum += gray[i];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + sum;
    }
  }
  for (let y = 0; y < h; y++) {
    const t = Math.max(0, y - 8), b = Math.min(h, y + 9);
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - 8), r = Math.min(w, x + 9);
      const sum = sums[b*(w+1)+r] - sums[b*(w+1)+l] - sums[t*(w+1)+r] + sums[t*(w+1)+l];
      const i = y * w + x;
      pixels.data.fill(150 + 7 * (gray[i] - sum / ((r-l)*(b-t))), i * 4, i * 4 + 3);
    }
  }
  ctx.putImageData(pixels, 0, 0);
}

function preview(img: HTMLImageElement, rotation: number, full: Rect, frame: Rect, detail: boolean) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, (detail ? 1500 : 1200) / Math.max(frame.width, frame.height));
  canvas.width = Math.max(1, Math.round(frame.width * scale));
  canvas.height = Math.max(1, Math.round(frame.height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / frame.width, canvas.height / frame.height);
  ctx.translate(full.width / 2 - frame.x, full.height / 2 - frame.y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  if (detail) enhanceRelief(ctx, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', detail ? .9 : .82).split(',')[1];
}

export async function guidedPanelSnap(img: HTMLImageElement, region: CropRegion, rotation: number,
  width: number | null, height: number | null, ctx: PanelSnapContext, signal: AbortSignal) {
  const full = rotatedFrame(img, rotation);
  const x = Math.max(0, region.x - region.width * .4), y = Math.max(0, region.y - region.height * .4);
  const detail = { x, y, width: Math.min(full.width, region.x + region.width * 1.4) - x,
    height: Math.min(full.height, region.y + region.height * 1.4) - y };
  if (detail.width < 2 || detail.height < 2) throw new Error('Place the crop inside the scan.');
  const { data, error } = await supabase.functions.invoke('plan-card-panels', { signal, body: {
    previews: [preview(img, rotation, full, full, false), preview(img, rotation, full, detail, true)],
    selection: normalizedBox(region, detail),
    layout: { panel: ctx.face.panelIndex + 1, side: ctx.face.side, panelCount: ctx.panelCount,
      isBooklet: ctx.isBooklet, isCover: ctx.isCover, scanFaces: ctx.scanFaces, detailInOverview: normalizedBox(detail, full),
      otherFaces: sameScanFaces(img, rotation, full, ctx) },
  } });
  signal.throwIfAborted();
  if (error) throw error;
  return guidedSnapRegion(data, region, detail, full, width, height);
}
