import type { CropRegion } from '@/components/PanelCropper/types';

const tools = ['layout', 'snap', 'fit', 'straighten'] as const;
type Tool = typeof tools[number];
type Size = { width: number; height: number };
type Face = { side: 'front' | 'back'; panelIndex: number };
type Pose = { x: number; y: number; w: number; h: number; angle: number };
export interface CropExample {
  group: string;
  scan: string;
  aspect: number;
  raw: Pose;
  shown: Pose;
}
interface Correction extends CropExample { saved: Pose; corrected: boolean }
const key = 'seatback-crop-feedback-v1/';

function frame(image: Size, angle: number) {
  const a = angle * Math.PI / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { width: c * image.width + s * image.height, height: s * image.width + c * image.height };
}

function pose(region: CropRegion | null, angle: number, image: Size): Pose {
  const { width, height } = frame(image, angle);
  return region ? { x: (region.x + region.width / 2) / width, y: (region.y + region.height / 2) / height,
    w: region.width / width, h: region.height / height, angle } : { x: .5, y: .5, w: 0, h: 0, angle };
}

const turn = (a: number) => ((a + 180) % 360 + 360) % 360 - 180;
const valid = (p: Pose) => p && [p.x, p.y, p.w, p.h, p.angle].every(Number.isFinite);
function read(group: string): Correction[] {
  try {
    const values = JSON.parse(localStorage.getItem(key + group) ?? '[]');
    return Array.isArray(values) ? values.filter(c => c?.group === group && typeof c.scan === 'string' &&
      Number.isFinite(c.aspect) && valid(c.raw) && valid(c.shown) && valid(c.saved)) : [];
  } catch { return []; }
}

function distance(a: Pose, b: Pose) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
}

function samePose(a: Pose, b: Pose) {
  return distance(a, b) < .00001 && Math.abs(turn(a.angle - b.angle)) < .005;
}

function groupKey(tool: Tool, face: Face, count: number, booklet: boolean) {
  return [tool, booklet ? 'book' : 'sheet', count, face.side, face.panelIndex].join('/');
}

// Keep the original measurement available when a saved crop is reopened later.
export function savedCropExamples(scan: string, face: Face, count: number, booklet: boolean,
  region: CropRegion, angle: number, image: Size) {
  return tools.flatMap(tool => {
    const sample = read(groupKey(tool, face, count, booklet)).find(c => c.scan === scan);
    const current = pose(tool === 'straighten' ? null : region, angle, image);
    return sample && samePose(current, sample.saved) ? [{ ...sample, shown: current }] : [];
  });
}

export function rememberCrop(example: CropExample, region: CropRegion | null, angle: number, image: Size) {
  const saved = pose(example.raw.w ? region : null, angle, image);
  const records = read(example.group);
  const prior = records.find(c => c.scan === example.scan);
  if (prior && samePose(prior.saved, saved) && samePose(prior.raw, example.raw)) return;
  // Accepting an already adjusted default must not amplify earlier corrections.
  const edited = !samePose(example.shown, saved);
  const corrected = !samePose(example.raw, saved) && (edited || !!prior?.corrected);
  const sample = { ...example, saved, corrected };
  const previous = records.filter(c => c.scan !== example.scan);
  previous.push(sample);
  try { localStorage.setItem(key + example.group, JSON.stringify(previous.slice(-40))); } catch { /* Saving the crop still works. */ }
}

export function suggestCrop<T extends CropRegion | null>(tool: Tool, scan: string, face: Face, count: number, booklet: boolean,
  image: Size, region: T, angle: number, lockedWidth: number | null = null, lockedHeight: number | null = null) {
  return applyCorrections(groupKey(tool, face, count, booklet), scan, image, region, angle, lockedWidth, lockedHeight);
}

export function suggestScanRotation(scan: string, image: Size, angle: number) {
  return applyCorrections('scan-orientation', scan, image, null, angle, null, null);
}

function applyCorrections<T extends CropRegion | null>(group: string, scan: string, image: Size, region: T, angle: number,
  lockedWidth: number | null, lockedHeight: number | null) {
  const raw = pose(region, angle, image);
  const aspect = image.width / image.height;
  const example: CropExample = { group, scan, raw, aspect, shown: raw };
  const candidates = read(group).filter(c => c.corrected && Math.abs(Math.log(c.aspect / aspect)) < .1 &&
    Math.abs(turn(c.raw.angle - angle)) < 6 && distance(c.raw, raw) < .09);
  const exact = candidates.find(c => c.scan === scan);
  const nearby = candidates.filter(c => Math.abs(turn(c.saved.angle - c.raw.angle)) <= 2 && distance(c.raw, c.saved) <= .05)
    .sort((a, b) => distance(a.raw, raw) - distance(b.raw, raw)).slice(0, 5);
  if (!exact && !nearby.length) return { region, rotation: angle, example };

  // For a repeat scan use its approved placement. Transfer only small, consistent
  // corrections between similar layouts, relative to the new suggestion.
  function adjust(field: keyof Pose) {
    if (exact) return exact.saved[field];
    const offsets = nearby.map(c => field === 'angle' ? turn(c.saved.angle - c.raw.angle) : c.saved[field] - c.raw[field])
      .sort((a, b) => a - b);
    const middle = Math.floor(offsets.length / 2);
    const median = (offsets[middle] + offsets[Math.floor((offsets.length - 1) / 2)]) / 2;
    return raw[field] + median * Math.min(.85, nearby.length / (nearby.length + 1));
  }
  const rotation = Math.round(adjust('angle') * 100) / 100;
  let adjusted = region;
  if (region) {
    const bounds = frame(image, rotation);
    const width = lockedWidth ?? Math.max(1, Math.round(adjust('w') * bounds.width));
    const height = lockedHeight ?? Math.max(1, Math.round(adjust('h') * bounds.height));
    if (width > Math.ceil(bounds.width) || height > Math.ceil(bounds.height)) return { region, rotation: angle, example };
    const x = Math.max(0, Math.min(Math.floor(bounds.width - width), Math.round(adjust('x') * bounds.width - width / 2)));
    const y = Math.max(0, Math.min(Math.floor(bounds.height - height), Math.round(adjust('y') * bounds.height - height / 2)));
    adjusted = { ...region, x, y, width, height };
  }
  example.shown = pose(adjusted, rotation, image);
  return { region: adjusted, rotation, example };
}

export type RefineCrop = <T extends CropRegion | null>(tool: Tool, region: T, angle: number) => { region: T; rotation: number };
