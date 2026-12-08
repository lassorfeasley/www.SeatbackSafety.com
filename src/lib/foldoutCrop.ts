import type { LibraryImage, PanelSlot } from '@/components/Wizard/types';
import { scanPaperStrip, scanPaperTilt } from './scanAlignment';
import { readAlongPaperAxis } from './autoStraighten';
import { anchorDivisions, learnedDivisions, type SpreadFace } from './spreadLayout';
import { spreadFaceBoundaries } from './panelEdges';
import { overlapHalfTurn } from './spreadOrientation';
import { reconcileSpreadGeometry } from './pairedSpread';
import { associatedScanFaces } from './scanFaces';

type Assignment = { imageId: string; face: number };
type Source = { image: LibraryImage; faces: number[] };
type Paper = NonNullable<ReturnType<typeof scanPaperStrip>>;
type Strip = Source & {
  paper: Paper;
  canvas: HTMLCanvasElement;
  rotation: number;
  direction: 'supplied' | 'read' | 'axis-only' | 'overlap';
  confirmed: PanelSlot[];
  dimensions: { width: number; height: number };
};

export function foldoutSources(images: LibraryImage[], assignments: Assignment[], booklet: boolean) {
  if (booklet || !assignments.some(a => a.face > 0) || !assignments.some(a => a.face < 0)) return null;
  const sources: Source[] = [];
  for (const image of images) {
    const faces = assignments.filter(a => a.imageId === image.id).map(a => a.face).sort((a,b) => a-b);
    if (!faces.length) continue;
    // Use this method only for explicitly associated, consecutive physical faces.
    // Overlapping assignments still have the per-scan planner as a fallback.
    const tags = associatedScanFaces([image.label], []);
    if (!faces.every((f,i) => tags.includes(f) && Math.sign(f) === Math.sign(faces[0]) && (!i || f === faces[i-1]+1))
        || tags.some(f => !faces.includes(f))) return null;
    sources.push({ image, faces });
  }
  return sources.some(s => s.faces.length > 1) ? sources : null;
}

// A new scan can supply the missing paper edge or the width of an opposite
// face. Revisit earlier automatic placements once for the new source layout.
export function foldoutLayoutKey(sources: Source[], existing: PanelSlot[]) {
  const scans = [...sources].sort((a,b) => a.image.id.localeCompare(b.image.id))
    .map(({ image, faces }) => [image.id, faces, image.rotationSource === 'edited' ? image.rotation : null]);
  const anchors = existing.filter(slot => slot.cropRegion && !slot.suggestion)
    .sort((a,b) => a.panelIndex - b.panelIndex || a.side.localeCompare(b.side)).map(slot => {
    const { x, y, width, height } = slot.cropRegion!;
    return [slot.panelIndex, slot.side, slot.imageId, slot.rotation, x, y, width, height];
  });
  return JSON.stringify(['shared-folds-v4', scans, anchors]);
}

function paperCanvas(img: HTMLImageElement, rotation: number, paper: Paper) {
  const a = rotation * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1400 / Math.max(paper.width, paper.height));
  canvas.width = Math.max(1, Math.round(paper.width * scale));
  canvas.height = Math.max(1, Math.round(paper.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.scale(canvas.width / paper.width, canvas.height / paper.height);
  ctx.translate((img.width*c + img.height*s)/2 - paper.x, (img.height*c + img.width*s)/2 - paper.y);
  ctx.rotate(a);
  ctx.drawImage(img, -img.width/2, -img.height/2);
  return canvas;
}

async function measure(source: Source, angle: number, confirmed: PanelSlot[], signal: AbortSignal, expectedHeight?: number): Promise<Strip | null> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = source.image.imageUrl;
  await img.decode();
  signal.throwIfAborted();
  const tilt = scanPaperTilt(img);
  let rotation = confirmed[0]?.rotation ?? (source.image.rotationSource === 'edited' || tilt == null
    ? angle : Math.round(angle/90)*90 - tilt);
  let paper = scanPaperStrip(img, rotation);
  let direction: Strip['direction'] = 'supplied';
  const fitsHeight = (candidate: Paper | null) => candidate &&
    (expectedHeight === undefined || Math.abs(candidate.height / expectedHeight - 1) <= .08);
  // An OCR reading from a scanner preview can put the open end of the paper
  // at the top. Establish the axis from the edges, then read its two possible
  // directions on the full scan. A hand-set angle is authoritative.
  if (!fitsHeight(paper) && !confirmed.length && source.image.rotationSource !== 'edited') {
    const alternate = scanPaperStrip(img, rotation + 90);
    if (alternate && fitsHeight(alternate)) {
      const skew = Math.round(rotation / 90) * 90 - rotation;
      const turn = await readAlongPaperAxis(img, skew, rotation + 90, signal).catch(() => null);
      signal.throwIfAborted();
      direction = turn === null ? 'axis-only' : 'read';
      rotation = turn === null ? rotation + 90 : turn - skew;
      paper = scanPaperStrip(img, rotation);
    }
  }
  if (!paper || !fitsHeight(paper)) return null;
  const canvas = paperCanvas(img, rotation, paper);
  return { ...source, paper, canvas, rotation, direction, confirmed, dimensions: { width: img.width, height: img.height } };
}

function thumbnail(strip: Strip, region: NonNullable<PanelSlot['cropRegion']>) {
  const { canvas, paper } = strip;
  const thumb = document.createElement('canvas');
  const scale = Math.min(1, 280 / region.width, 650 / region.height);
  thumb.width = Math.max(1, Math.round(region.width*scale));
  thumb.height = Math.max(1, Math.round(region.height*scale));
  thumb.getContext('2d')!.drawImage(canvas, (region.x-paper.x)*canvas.width/paper.width,
    (region.y-paper.y)*canvas.height/paper.height, region.width*canvas.width/paper.width,
    region.height*canvas.height/paper.height, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL('image/jpeg', .85);
}

function flipStrip(strip: Strip) {
  const { canvas, rotation, dimensions, paper } = strip;
  const angle = rotation * Math.PI / 180;
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const flipped = document.createElement('canvas');
  flipped.width = canvas.width;
  flipped.height = canvas.height;
  const ctx = flipped.getContext('2d', { willReadFrequently: true })!;
  ctx.translate(canvas.width, canvas.height);
  ctx.scale(-1, -1);
  ctx.drawImage(canvas, 0, 0);
  strip.rotation = (rotation + 180 + 360) % 360;
  strip.paper = { ...paper, x: Math.round(dimensions.width*c + dimensions.height*s - paper.x - paper.width),
    y: Math.round(dimensions.height*c + dimensions.width*s - paper.y - paper.height),
    clipped: paper.clipped === 'left' ? 'right' : paper.clipped === 'right' ? 'left' : null };
  strip.canvas = flipped;
}

// Adjacent scans can share the same illustrated area in their overhang. Use
// only a peer with a known direction and require the available matches to agree.
function orientOverlaps(strips: Strip[], trusted: ReadonlySet<string>) {
  const reliable = strips.filter(s => s.direction === 'read' ||
    (s.direction !== 'axis-only' && (trusted.has(s.image.id) || s.confirmed.length || s.image.rotationSource === 'edited')));
  const pixels = new Map<Strip, ImageData>();
  function sample(strip: Strip) {
    let data = pixels.get(strip);
    if (!data) {
      const { canvas } = strip;
      const preview = document.createElement('canvas');
      const scale = Math.min(1, 160 / canvas.height, 1200 / canvas.width);
      preview.width = Math.max(1, Math.round(canvas.width * scale));
      preview.height = Math.max(1, Math.round(canvas.height * scale));
      const ctx = preview.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
      data = ctx.getImageData(0, 0, preview.width, preview.height);
      pixels.set(strip, data);
    }
    return data;
  }
  for (const strip of strips) {
    if (reliable.includes(strip)) continue;
    const votes = new Set<0 | 180>();
    for (const peer of reliable) {
      if (Math.sign(strip.faces[0]) !== Math.sign(peer.faces[0]) || (!strip.paper.clipped && !peer.paper.clipped)) continue;
      if (strip.faces[0] !== peer.faces[peer.faces.length-1] + 1 &&
          peer.faces[0] !== strip.faces[strip.faces.length-1] + 1) continue;
      const turn = overlapHalfTurn(sample(strip), sample(peer));
      if (turn !== null) votes.add(turn);
    }
    if (votes.size === 1) {
      if (votes.has(180)) flipStrip(strip);
      strip.direction = 'overlap';
    } else if (votes.size > 1) strip.direction = 'axis-only';
  }
}

export async function cropFoldout(sources: Source[], rotations: Map<string, number>, existing: PanelSlot[],
  history: SpreadFace[][], signal: AbortSignal, layoutKey = foldoutLayoutKey(sources, existing),
  trustedDirections: ReadonlySet<string> = new Set()) {
  const strips: Strip[] = [];
  const unresolved: PanelSlot[] = [];
  function flagSource(source: Source, rotation: number) {
    for (const face of source.faces) {
      const panelIndex = Math.abs(face) - 1, side = face > 0 ? 'front' : 'back';
      const previous = existing.find(s => s.panelIndex === panelIndex && s.side === side);
      if (previous && !previous.suggestion && (previous.cropRegion || previous.dirty)) continue;
      unresolved.push({ panelIndex, side, imageId: source.image.id, rotation, cropRegion: null,
        thumbnailUrl: null, dirty: true, suggestion: 'uncertain', foldoutLayout: layoutKey });
    }
  }
  for (const source of sources) {
    const confirmed = existing.filter(s => s.imageId === source.image.id && s.cropRegion && !s.suggestion);
    const rotation = rotations.get(source.image.id) ?? source.image.rotation;
    const strip = await measure(source, rotation, confirmed, signal).catch(() => null);
    signal.throwIfAborted();
    if (strip) strips.push(strip);
    else flagSource(source, rotation);
  }
  // If no partial strip is visible, the per-scan planner can still recognize
  // a sheet against a low-contrast bed. A known clipped end must keep its mask.
  if (strips.length < sources.length && !strips.some(s => s.paper.clipped)) return null;
  // A four-edge outline fits either axis. A majority of scans agreeing on
  // physical height can still expose one sideways sheet before its folds are cut.
  const heights = strips.map(s => s.paper.height).sort((a,b) => a-b);
  const medianHeight = heights[Math.floor(heights.length/2)];
  if (heights.filter(h => Math.abs(h/medianHeight - 1) <= .08).length > heights.length/2) {
    for (let i = strips.length - 1; i >= 0; i--) {
      const strip = strips[i];
      if (Math.abs(strip.paper.height/medianHeight - 1) <= .08 || strip.confirmed.length ||
          strip.image.rotationSource === 'edited') continue;
      const corrected = await measure(strip, strip.rotation, strip.confirmed, signal, medianHeight).catch(() => null);
      signal.throwIfAborted();
      if (corrected) strips[i] = corrected;
      else {
        strips.splice(i, 1);
        flagSource(strip, strip.rotation);
      }
    }
  }
  orientOverlaps(strips, trustedDirections);
  const complete = strips.filter(s => !s.paper.clipped && s.direction !== 'axis-only');
  // Compare widths relative to paper height so different preview margins
  // cannot influence the estimate. Physical panel counts can differ per scan.
  const pitches = complete.map(s => s.paper.width / s.faces.length / s.paper.height).sort((a,b) => a-b);
  const ratios = new Map<number, number>();
  for (const slot of existing) {
    if (slot.cropRegion && !slot.suggestion) ratios.set(slot.panelIndex, slot.cropRegion.width / slot.cropRegion.height);
  }
  const pitch = pitches[Math.floor(pitches.length/2)];
  const slots: PanelSlot[] = [];
  const bounded = new Set(complete.map(s => s.image.id));
  const exterior = new Map<string, 'left' | 'right'>();
  // Measure bounded spreads first. Next, a single face can locate a boundary
  // on a partial spread and supply its own width for a longer reverse scan.
  strips.sort((a,b) => Number(!!a.paper.clipped)-Number(!!b.paper.clipped) || a.faces.length-b.faces.length);
  for (const strip of strips) {
    const { paper, canvas, faces, image, confirmed, rotation } = strip;
    if (strip.direction === 'axis-only') {
      flagSource(strip, rotation);
      continue;
    }
    if (paper.clipped && !pitch && faces.some(face => !ratios.has(Math.abs(face)-1))) {
      flagSource(strip, rotation);
      continue;
    }
    const hints = learnedDivisions(faces, paper.width/paper.height, history);
    const expected = faces.map((face,i) => paper.clipped
      ? (ratios.get(Math.abs(face)-1) ?? pitch) * paper.height * canvas.width / paper.width
      : (hints[i+1]-hints[i]) * canvas.width);
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let edges = spreadFaceBoundaries(pixels, expected, paper.clipped);
    if (edges.length !== faces.length+1) {
      flagSource(strip, rotation);
      continue;
    }
    edges = anchorDivisions(edges, faces, confirmed.map(slot => ({ ...slot.cropRegion!, rotation: slot.rotation,
      face: (slot.panelIndex+1) * (slot.side === 'front' ? 1 : -1) })), paper, rotation);
    if (paper.clipped) exterior.set(image.id, paper.clipped === 'left' ? 'right' : 'left');
    faces.forEach((face,i) => {
      const panelIndex = Math.abs(face) - 1;
      const side = face > 0 ? 'front' : 'back';
      const left = Math.round(edges[i]*paper.width);
      const width = Math.round(edges[i+1]*paper.width) - left;
      if (!ratios.has(panelIndex)) ratios.set(panelIndex, width/paper.height);
      slots.push(confirmed.find(s => s.panelIndex === panelIndex && s.side === side) ?? {
        panelIndex, side, imageId: image.id, rotation, dirty: true, suggestion: 'uncertain',
        foldoutLayout: layoutKey, placementReview: { verdict: 'unclear' }, thumbnailUrl: null,
        inferredOrientation: strip.direction === 'supplied' && !trustedDirections.has(image.id),
        cropRegion: { id: crypto.randomUUID(), x: paper.x+left, y: paper.y, width, height: paper.height },
      });
    });
  }
  const dimensions = new Map(strips.map(s => [s.image.id, s.dimensions]));
  const rejected = new Set<PanelSlot>();
  const changes = reconcileSpreadGeometry(slots, dimensions, bounded, exterior, rejected);
  const proposed = slots.filter(slot => slot.suggestion).map(slot => {
    if (rejected.has(slot)) return { ...slot, cropRegion: null, thumbnailUrl: null };
    const cropRegion = changes.get(slot) ?? slot.cropRegion!;
    const strip = strips.find(s => s.image.id === slot.imageId)!;
    return { ...slot, cropRegion, thumbnailUrl: thumbnail(strip, cropRegion) };
  });
  return [...proposed, ...unresolved];
}
