import { supabase } from './supabase';
import { extractCropWithRotation } from '@/components/PanelCropper/utils';
import { panelGeometry } from './panelGeometry';
import type { LibraryImage, PanelSlot } from '@/components/Wizard/types';

async function load(url: string) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}

async function preview(scan: LibraryImage, budget: number) {
  const img = await load(scan.imageUrl);
  const angle = scan.rotation * Math.PI / 180;
  const width = Math.abs(Math.cos(angle)) * img.width + Math.abs(Math.sin(angle)) * img.height;
  const height = Math.abs(Math.sin(angle)) * img.width + Math.abs(Math.cos(angle)) * img.height;
  const canvas = document.createElement('canvas');
  for (let dim = 1440; dim >= 180; dim = Math.floor(dim * .75)) {
    const scale = Math.min(1, dim / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(scale, scale);
    ctx.rotate(angle);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    const jpeg = canvas.toDataURL('image/jpeg', .82).split(',')[1];
    if (jpeg && jpeg.length <= budget) return jpeg;
  }
  throw new Error('This scan is too large to analyze.');
}

export async function proposePanels(scans: LibraryImage[], signal: AbortSignal, progress: (text: string) => void) {
  if (scans.length > 64) throw new Error('Automatic layout supports up to 64 scans per card.');
  const previews = [];
  for (const [i, scan] of scans.entries()) {
    signal.throwIfAborted();
    progress(`Preparing scan ${i + 1} of ${scans.length}…`);
    previews.push(await preview(scan, Math.floor(4_800_000 / scans.length)));
  }
  signal.throwIfAborted();
  progress('Finding panel edges, orientation and reading order…');
  const { data, error } = await supabase.functions.invoke('plan-card-panels', { body: { previews }, signal });
  if (error || !data || !Number.isInteger(data.panelCount) || data.panelCount < 1 ||
      data.panelCount > 128 || typeof data.isBooklet !== 'boolean' || !Array.isArray(data.panels)) {
    throw new Error('Automatic layout could not finish. Retry or crop the panels manually.');
  }
  signal.throwIfAborted();
  progress('Building review thumbnails…');
  const slots: PanelSlot[] = [];
  for (const [i, scan] of scans.entries()) {
    signal.throwIfAborted();
    const panels = data.panels.filter((p: {scan?: number} | null) => p?.scan === i + 1);
    if (!panels.length) continue;
    const img = await load(scan.imageUrl);
    for (const p of panels) {
      signal.throwIfAborted();
      if (!Number.isInteger(p.panel) || p.panel < 1 || p.panel > data.panelCount ||
          !['front', 'back'].includes(p.side) || slots.some(s => s.panelIndex === p.panel - 1 && s.side === p.side)) continue;
      const geometry = panelGeometry(p.corners, img.width, img.height, scan.rotation);
      if (!geometry) continue;
      const {rotation, ...rect} = geometry;
      const cropRegion = { ...rect, id: crypto.randomUUID() };
      const thumb = await extractCropWithRotation(img, cropRegion, rotation, { targetWidth: 280 });
      const thumbnailUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(thumb);
      });
      slots.push({ panelIndex: p.panel - 1, side: p.side, imageId: scan.id, rotation,
        cropRegion, thumbnailUrl, dirty: true, suggestion: p.uncertain === false ? 'draft' : 'uncertain' });
    }
  }
  if (!slots.length) throw new Error('No panel edges could be identified. Retry or crop manually.');
  const coverSlot = slots.find(s => s.panelIndex + 1 === data.cover?.panel && s.side === data.cover?.side);
  return { slots, count: Number(data.panelCount), booklet: Boolean(data.isBooklet),
    cover: coverSlot ? { spreadIndex: coverSlot.panelIndex, side: coverSlot.side } : null };
}

export type PanelDraft = Awaited<ReturnType<typeof proposePanels>>;
