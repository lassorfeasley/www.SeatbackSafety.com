import { cropFoldout, foldoutLayoutKey, foldoutSources } from './foldoutCrop';
import { canAutoMatch, matchCropSize } from './pairedCropSize';
import { suggestCrop, suggestScanRotation } from './cropFeedback';
import { checkOrientation } from './scanOrientationQueue';
import { oppositeScans, pairedRotation, sideReading, type SideReading } from './pairedOrientation';
import { orientationQuarter } from './scanOrientation';
import { reviewPlacements } from './reviewPlacements';
import { supabase } from './supabase';
import { extractCropWithRotation } from '@/components/PanelCropper/utils';
import { levelOuterCrop, scanPaperCorners } from './scanAlignment';
import { orderedSpread, inferredSpread, learnedDivisions, anchorDivisions, type SpreadFace } from './spreadLayout';
import { readDraft } from './intakeDraft';
import { associatedScanFaces } from './scanFaces';
import { spreadBoundaries } from './panelEdges';
import { panelGeometry } from './panelGeometry';
import type { LibraryImage, PanelSlot } from '@/components/Wizard/types';

async function load(url: string) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}

async function cropThumbnail(img: HTMLImageElement, cropRegion: NonNullable<PanelSlot['cropRegion']>, rotation: number) {
  const thumb = await extractCropWithRotation(img, cropRegion, rotation, { targetWidth: 280 });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(thumb);
  });
}

// Match a proposal to its opposite face, preferring a saved or reviewed reference.
export async function reconcilePanelSizes(slots: PanelSlot[], images: LibraryImage[], activeIndex: number | undefined,
  signal: AbortSignal) {
  const replacements = new Map<PanelSlot, PanelSlot>();
  const sources = new Map<string, Promise<HTMLImageElement>>();
  for (const slot of slots) {
    const candidate = slot.sizeCandidate;
    if (!candidate || !slot.suggestion || slot.panelIndex === activeIndex) continue;
    const target = slots.find(s => s.panelIndex === slot.panelIndex && s.side !== slot.side)?.cropRegion;
    const image = images.find(i => i.id === slot.imageId);
    if (!target || !image?.imageUrl || !canAutoMatch(candidate, target)) continue;
    signal.throwIfAborted();
    try {
      if (!sources.has(image.id)) sources.set(image.id, load(image.imageUrl));
      const img = await sources.get(image.id)!;
      const neighbors = slots.flatMap(n => n !== slot && n.imageId === slot.imageId &&
        n.rotation === slot.rotation && (n.cropRegion || n.sizeCandidate) ? [n.cropRegion ?? n.sizeCandidate!] : []);
      const region = matchCropSize(candidate, target, img, slot.rotation, neighbors);
      if (!region) continue;
      const thumbnailUrl = await cropThumbnail(img, region, slot.rotation);
      signal.throwIfAborted();
      replacements.set(slot, { ...slot, sizeCandidate: undefined, cropRegion: region, thumbnailUrl, dirty: true,
        suggestion: 'uncertain', placementReview: { verdict: 'unclear' } });
    } catch { signal.throwIfAborted(); }
  }
  return replacements;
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
      const {rotation: proposedAngle, ...rect} = geometry;
      const aligned = levelOuterCrop(img, { ...rect, id: crypto.randomUUID() }, proposedAngle, null, null);
      const face = { panelIndex: p.panel - 1, side: p.side };
      const {region: cropRegion, rotation, example} = suggestCrop('layout', scan.id, face,
        assigned?.panelCount ?? data.panelCount, assigned?.isBooklet ?? data.isBooklet, img, aligned.region, aligned.rotation);
      const thumbnailUrl = await cropThumbnail(img, cropRegion, rotation);
      slots.push({ ...face, cropExample: example, imageId: scan.id, rotation,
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

// Read crop coordinates only. Completed corrections from earlier app versions
// are examples too, including a face the user drew without any proposal.
async function savedSpreads(panelCount: number, booklet: boolean, signal: AbortSignal) {
  const { data } = await supabase.from('safety_cards')
    .select('id,wizard_step,card_sides(side,card_panels(panel_index,panel_crops(scan_id,x,y,width,height,rotation_deg)))')
    .eq('panel_count', panelCount).eq('is_booklet', booklet)
    .order('created_at', { ascending: false }).limit(80).abortSignal(signal);
  const scans = new Map<string, SpreadFace[]>();
  for (const card of data ?? []) {
    const byFace = new Map<number, { scanId: string; crop: SpreadFace }>();
    for (const side of card.card_sides ?? []) {
      for (const panel of side.card_panels ?? []) {
        const crop = panel.panel_crops?.[0];
        if (!crop) continue;
        const face = (panel.panel_index + 1) * (side.side === 'front' ? 1 : -1);
        byFace.set(face, { scanId: crop.scan_id, crop: { ...crop, face, rotation: crop.rotation_deg } });
      }
    }
    if (card.wizard_step === 2) {
      const draft = await readDraft<{ dirty: PanelSlot[] }>(`intake-crops-${card.id}`).catch(() => undefined);
      for (const slot of draft?.dirty ?? []) {
        const face = (slot.panelIndex + 1) * (slot.side === 'front' ? 1 : -1);
        byFace.delete(face);
        if (slot.imageId && slot.cropRegion && !slot.suggestion) {
          byFace.set(face, { scanId: slot.imageId, crop: { ...slot.cropRegion, face, rotation: slot.rotation } });
        }
      }
    }
    for (const { scanId, crop } of byFace.values()) {
      const group = scans.get(scanId) ?? [];
      group.push(crop);
      scans.set(scanId, group);
    }
  }
  return scans;
}

// Keep the tagged face editable even if the remote planner misses it. All
// locally estimated boundaries need a human check, including equal-width guesses.
async function localAssignedCrops(scan: LibraryImage, faces: number[], missing: Set<number>, panelCount: number, booklet: boolean, signal: AbortSignal,
  history: SpreadFace[][], saved: SpreadFace[], infer = false) {
  const img = await load(scan.imageUrl);
  signal.throwIfAborted();
  const corners = scanPaperCorners(img);
  const first = ((-Math.round(scan.rotation / 90) % 4) + 4) % 4;
  const outline = corners && panelGeometry([...corners.slice(first), ...corners.slice(0, first)], img.width, img.height);
  const rotation = saved[0]?.rotation ?? outline?.rotation ?? scan.rotation;
  const angle = rotation * Math.PI / 180;
  const w = img.width * Math.abs(Math.cos(angle)) + img.height * Math.abs(Math.sin(angle));
  const h = img.height * Math.abs(Math.cos(angle)) + img.width * Math.abs(Math.sin(angle));
  const projected = corners?.map(([u, v]) => {
    const x = (u / 1000 - .5) * img.width, y = (v / 1000 - .5) * img.height;
    return [w / 2 + x * Math.cos(angle) - y * Math.sin(angle), h / 2 + x * Math.sin(angle) + y * Math.cos(angle)];
  });
  const xs = projected?.map(p => p[0]), ys = projected?.map(p => p[1]);
  const paper = xs && ys ? { x: Math.round(Math.min(...xs)), y: Math.round(Math.min(...ys)),
    width: Math.round(Math.max(...xs) - Math.min(...xs)), height: Math.round(Math.max(...ys) - Math.min(...ys)) }
    : { x: 0, y: 0, width: Math.round(w), height: Math.round(h) };
  // Upright fold-outs run in signed ascending order on both sides. A
  // booklet spread pairs a negative (left) face with a positive (right) face.
  const aspect = paper.width / paper.height;
  const spread = infer ? inferredSpread(faces[0], booklet, aspect, history) : orderedSpread(faces, booklet);
  if (infer && !spread) return [];
  const ordered = spread ?? faces;
  if (!spread && faces.length > 1) return [];
  let edges = [0, 1];
  if (spread) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1200 / Math.max(paper.width, paper.height));
    canvas.width = Math.max(1, Math.round(paper.width * scale));
    canvas.height = Math.max(1, Math.round(paper.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.scale(canvas.width / paper.width, canvas.height / paper.height);
    ctx.translate(w / 2 - paper.x, h / 2 - paper.y);
    ctx.rotate(angle);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    const hints = learnedDivisions(ordered, aspect, history);
    const detected = spreadBoundaries(ctx.getImageData(0, 0, canvas.width, canvas.height), ordered.length, hints, infer);
    if (!detected.length) return [];
    edges = anchorDivisions(detected, ordered, saved, paper, rotation);
  }
  const slots: PanelSlot[] = [];
  for (const [index, face] of ordered.entries()) {
    if (!missing.has(face)) continue;
    signal.throwIfAborted();
    const part = spread ? index : 0;
    const left = Math.round(edges[part] * paper.width);
    const width = Math.round(edges[part + 1] * paper.width) - left;
    if (width < 2) continue;
    const cropRegion = { id: crypto.randomUUID(), x: paper.x + left, y: paper.y, width, height: paper.height };
    // Adjacent crops share a coordinate frame and exactly one boundary per fold.
    const aligned = spread ? { region: cropRegion, rotation } : levelOuterCrop(img, cropRegion, rotation, null, null);
    const slotFace: Pick<PanelSlot, 'panelIndex' | 'side'> = { panelIndex: Math.abs(face) - 1, side: face > 0 ? 'front' : 'back' };
    const learned = spread ? null : suggestCrop('layout', scan.id, slotFace, panelCount, booklet, img, aligned.region, aligned.rotation);
    const placement = learned ?? aligned;
    slots.push({ ...slotFace, imageId: scan.id, cropExample: learned?.example,
      cropRegion: placement.region, rotation: placement.rotation, thumbnailUrl: await cropThumbnail(img, placement.region, placement.rotation), dirty: true,
      suggestion: 'uncertain', placementReview: { verdict: 'unclear' } });
  }
  return slots;
}

export async function proposeAssignedPanels(images: LibraryImage[], assignments: { face: number; imageId: string }[],
  missing: Set<number>, panelCount: number, isBooklet: boolean, signal: AbortSignal,
  progress: (message: string) => void, onCrops: (slots: PanelSlot[]) => void, existing: PanelSlot[] = []) {
  let archive: Map<string, SpreadFace[]> | undefined;
  const sources = [...new Set(assignments.filter(a => missing.has(a.face)).map(a => a.imageId))];
  const peers = oppositeScans(images, assignments);
  const readings = new Map<string, SideReading>();
  const needed = new Set(sources);
  for (const id of sources) {
    const peer = peers.get(id);
    if (peer) needed.add(peer);
  }
  const foldout = foldoutSources(images, assignments, isBooklet);
  for (const source of foldout ?? []) needed.add(source.image.id);
  for (const id of needed) {
    const image = images.find(img => img.id === id);
    if (!image) continue;
    progress(`Checking scan orientation · ${readings.size + 1} of ${needed.size}`);
    const measured = await checkOrientation(id, image.imageFile ?? image.imageUrl).catch(() => null);
    signal.throwIfAborted();
    const size = measured?.dimensions ?? image.imageDimensions;
    let rotation = image.rotation;
    if (image.rotationSource !== 'edited' && measured) {
      const raw = orientationQuarter(measured, rotation) - (measured.tilt ?? 0);
      rotation = size ? suggestScanRotation(id, size, raw).rotation : raw;
    }
    let aspect = measured?.paperAspect ?? (size ? size.width / size.height : 0);
    if (!aspect && peers.has(id)) {
      const decoded = await load(image.imageUrl).catch(() => null);
      if (decoded) aspect = decoded.width / decoded.height;
      signal.throwIfAborted();
    }
    readings.set(id, sideReading(measured, rotation, aspect, image.rotationSource === 'edited'));
  }
  function orientationFor(imageId: string, faces: number[]) {
    const reading = readings.get(imageId)!;
    const peerId = peers.get(imageId);
    const peer = peerId && readings.get(peerId);
    const paired = peer ? pairedRotation(reading, peer, faces.every(n => n < 0)) : null;
    return { rotation: paired ?? reading.rotation, orientationPeer: peerId, inferredOrientation: paired !== null };
  }
  const layoutKey = foldout && foldoutLayoutKey(foldout, existing);
  if (foldout && layoutKey) {
    progress('Measuring paper edges and matching folds across the scans…');
    const rotations = new Map(foldout.map(s => [s.image.id, orientationFor(s.image.id, s.faces).rotation]));
    const trusted = new Set([...readings].filter(([, reading]) => reading.strength >= 3).map(([id]) => id));
    archive = await savedSpreads(panelCount, false, signal).catch(() => new Map<string, SpreadFace[]>());
    signal.throwIfAborted();
    const crops = await cropFoldout(foldout, rotations, existing, [...archive.values()], signal, layoutKey, trusted);
    signal.throwIfAborted();
    if (crops) {
      onCrops(crops.map(slot => ({ ...slot, orientationPeer: peers.get(slot.imageId!),
        inferredOrientation: slot.inferredOrientation || orientationFor(slot.imageId!, [slot.side === 'front' ? 1 : -1]).inferredOrientation })));
      return;
    }
  }
  const batch: PanelSlot[] = [];
  for (const [i, imageId] of sources.entries()) {
    signal.throwIfAborted();
    const image = images.find(img => img.id === imageId);
    if (!image) continue;
    const faces = assignments.filter(a => a.imageId === imageId).map(a => a.face);
    try {
      const { rotation, orientationPeer, inferredOrientation } = orientationFor(imageId, faces);
      const scan = { ...image, rotation };
      const emit = (slots: PanelSlot[]) => {
        const crops = slots.map(slot => ({ ...slot, orientationPeer, inferredOrientation }));
        if (layoutKey) batch.push(...crops.map(slot => ({ ...slot, foldoutLayout: layoutKey })));
        else onCrops(crops);
      };
      const remaining = new Set(faces.filter(face => missing.has(face)));
      // A source can include a face already assigned to a better overlapping scan.
      // Keep that face in the physical layout, but emit only the requested slots.
      const tagged = associatedScanFaces([image.label], []).filter(face => Math.abs(face) <= panelCount);
      const physical = [...new Set([...faces, ...tagged])];
      const unassigned = new Set([...missing].filter(face => !assignments.some(a => a.face === face)));
      const infer = panelCount > 1 && !tagged.length && faces.length === 1 && unassigned.size > 0;
      if (orderedSpread(physical, isBooklet) || infer || (inferredOrientation && physical.length === 1)) {
        archive ??= await savedSpreads(panelCount, isBooklet, signal).catch(() => new Map<string, SpreadFace[]>());
        signal.throwIfAborted();
        const neighbors = existing.flatMap(slot => slot.imageId === imageId && slot.cropRegion && !slot.suggestion
          ? [{ ...slot.cropRegion, face: (slot.panelIndex + 1) * (slot.side === 'front' ? 1 : -1), rotation: slot.rotation }] : []);
        const saved = [...neighbors, ...(archive.get(imageId) ?? []).filter(p => !neighbors.some(n => n.face === p.face))];
        progress(`Finding shared folds on scan ${i + 1} of ${sources.length}…`);
        try {
          const eligible = infer ? new Set([...remaining, ...unassigned]) : remaining;
          const crops = await localAssignedCrops(scan, physical, eligible, panelCount, isBooklet, signal, [...archive.values()], saved, infer);
          signal.throwIfAborted();
          for (const s of crops) remaining.delete((s.panelIndex + 1) * (s.side === 'front' ? 1 : -1));
          emit(crops);
        } catch { signal.throwIfAborted(); }
        if (!remaining.size) continue;
      }
      try {
        const draft = await proposePanels([scan], signal, message => progress(`Scan ${i + 1} of ${sources.length} · ${message}`), { faces, panelCount, isBooklet });
        signal.throwIfAborted();
        emit(draft.slots.filter(s => remaining.delete((s.panelIndex + 1) * (s.side === 'front' ? 1 : -1))));
      } catch {
        signal.throwIfAborted();
      }
      if (remaining.size) {
        progress(`Fitting remaining faces on scan ${i + 1} to paper edges and creases…`);
        const local = await localAssignedCrops(scan, physical, remaining, panelCount, isBooklet, signal, [], []);
        signal.throwIfAborted();
        emit(local);
      }
    } catch {
      signal.throwIfAborted();
      // Keep successful crops if another source is unreadable or ambiguous.
    }
  }
  if (layoutKey && batch.length) onCrops(batch);
}
