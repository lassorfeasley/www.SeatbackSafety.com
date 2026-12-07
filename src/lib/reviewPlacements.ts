import type { CropRegion } from '@/components/PanelCropper/types';
import { supabase } from './supabase';
import { readPlacementReview, type PlacementReview } from './placementVerdict';

interface Placement {
  face: number;
  region: CropRegion;
  rotation: number;
}

// Outline the actual rectangular editor crops on a copy of the source.
// Each crop lives in its own expanded, rotated coordinate system.
export async function reviewPlacements(img: HTMLImageElement, placements: Placement[],
  panelCount: number, isBooklet: boolean, signal: AbortSignal) {
  let reviews: unknown;
  try {
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1440 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = () => canvas.toDataURL('image/jpeg', .82).split(',')[1];
    const original = jpeg();
    for (const { face, region, rotation } of placements) {
      const a = rotation * Math.PI / 180;
      const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      ctx.save();
      ctx.scale(canvas.width / img.width, canvas.height / img.height);
      ctx.translate(img.width / 2, img.height / 2);
      ctx.rotate(-a);
      ctx.translate(-(img.width*c + img.height*s)/2, -(img.width*s + img.height*c)/2);
      ctx.strokeStyle = '#ff2ca3';
      ctx.lineWidth = 2 / scale;
      ctx.strokeRect(region.x, region.y, region.width, region.height);
      const label = (face > 0 ? 'F' : 'B') + Math.abs(face);
      const fontSize = Math.min(18 / scale, region.height / 5, region.width / (label.length + 1));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(region.x, region.y, ctx.measureText(label).width + fontSize / 2, fontSize * 1.3);
      ctx.fillStyle = '#111111';
      ctx.fillText(label, region.x + fontSize / 4, region.y + fontSize);
      ctx.restore();
    }
    const { data, error } = await supabase.functions.invoke('plan-card-panels', { signal,
      body: { previews: [original, jpeg()], review: { panelCount, isBooklet, faces: placements.map(p => p.face) } } });
    if (!error) reviews = data?.reviews;
  } catch {
    signal.throwIfAborted();
  }
  signal.throwIfAborted();
  return new Map<number, PlacementReview>(placements.map(p => [p.face, readPlacementReview(reviews, p.face)]));
}
