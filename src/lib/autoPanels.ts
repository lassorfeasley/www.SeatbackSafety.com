import { reviewPlacements } from './reviewPlacements';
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

interface AssignedLayout {
  panelCount: number;
  isBooklet: boolean;
  faces: number[];
}

// An assigned request describes one scan using the card's existing face numbers.
export async function proposePanels(scans: LibraryImage[], signal: AbortSignal, progress: (text: string) => void,
  assigned?: AssignedLayout) {
  if (scans.length > 64) throw new Error('Automatic layout supports up to 64 scans per card.');
  const previews = [];
  for (const [i, scan] of scans.entries()) {
    signal.throwIfAborted();
    progress(`Preparing scan ${i + 1} of ${scans.length}…`);
    previews.push(await preview(scan, Math.floor(4_800_000 / scans.length)));
  }
  signal.throwIfAborted();
  progress('Finding panel edges, orientation and reading order…');
  const { data, error } = await supabase.functions.invoke('plan-card-panels', { body: { previews, assigned }, signal });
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
      if (!Number.isInteger(p.panel) || p.panel < 1 || p.panel > (assigned?.panelCount ?? data.panelCount) ||
          (assigned && !assigned.faces.includes(p.panel * (p.side === 'front' ? 1 : -1))) ||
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
    const proposed = slots.filter(slot => slot.imageId === scan.id && slot.cropRegion);
    if (proposed.length) {
      progress('Checking proposed folds and paper edges against the original scan…');
      const faceId = (s: PanelSlot) => (s.panelIndex + 1) * (s.side === 'front' ? 1 : -1);
      const reviews = await reviewPlacements(img, proposed.map(s => ({
        face: faceId(s), rotation: s.rotation, region: s.cropRegion!,
      })), assigned?.panelCount ?? data.panelCount, assigned?.isBooklet ?? data.isBooklet, signal);
      for (const slot of proposed) {
        slot.placementReview = reviews.get(faceId(slot));
        if (slot.placementReview?.verdict !== 'ok') slot.suggestion = 'uncertain';
      }
    }
  }
  if (!slots.length) throw new Error('No panel edges could be identified. Retry or crop manually.');
  const coverSlot = slots.find(s => s.panelIndex + 1 === data.cover?.panel && s.side === data.cover?.side);
  return { slots, count: Number(data.panelCount), booklet: Boolean(data.isBooklet),
    cover: coverSlot ? { spreadIndex: coverSlot.panelIndex, side: coverSlot.side } : null };
}

export type PanelDraft = Awaited<ReturnType<typeof proposePanels>>;

export async function proposeAssignedPanels(images: LibraryImage[], assignments: { face: number; imageId: string }[],
  missing: Set<number>, panelCount: number, isBooklet: boolean, signal: AbortSignal,
  progress: (message: string) => void, onCrops: (slots: PanelSlot[]) => void) {
  const sources = [...new Set(assignments.filter(a => missing.has(a.face)).map(a => a.imageId))];
  for (const [i, imageId] of sources.entries()) {
    signal.throwIfAborted();
    const image = images.find(img => img.id === imageId);
    if (!image) continue;
    const faces = assignments.filter(a => a.imageId === imageId).map(a => a.face);
    progress(`Finding panel crops on scan ${i + 1} of ${sources.length}…`);
    try {
      const scan = { ...image, rotation: image.rotation || image.orientedPreview || 0 };
      const draft = await proposePanels([scan], signal, message => progress(`Scan ${i + 1} of ${sources.length} · ${message}`), { faces, panelCount, isBooklet });
      signal.throwIfAborted();
      onCrops(draft.slots.filter(s => missing.has((s.panelIndex + 1) * (s.side === 'front' ? 1 : -1))));
    } catch {
      signal.throwIfAborted();
      // Keep successful crops if another source is unreadable or ambiguous.
    }
  }
}
