import { associatedScanFaces } from './scanFaces.ts';
import type { ScanOrientation } from './scanOrientation';

type Assignment = { face: number; imageId: string };

// Only compare opposite views of exactly the same contiguous stretch of paper.
export function oppositeScans(images: { id: string; label: string }[], assignments: Assignment[]) {
  const groups = images.map(image => {
    const faces = [...new Set([...associatedScanFaces([image.label], []),
      ...assignments.filter(a => a.imageId === image.id).map(a => a.face)])].sort((a, b) => a - b);
    return { id: image.id, faces };
  }).filter(g => g.faces.length > 0 && g.faces.every((n, i) =>
    Math.sign(n) === Math.sign(g.faces[0]) && (!i || n === g.faces[i - 1] + 1)));
  const peers = new Map<string, string>();
  for (const group of groups) {
    const opposite = groups.filter(g => g.faces.length === group.faces.length &&
      group.faces.every((n, i) => -n === g.faces[g.faces.length - 1 - i]));
    if (opposite.length === 1) peers.set(group.id, opposite[0].id);
  }
  for (const [id, peer] of peers) {
    if (peers.get(peer) !== id) peers.delete(id);
  }
  return peers;
}

export interface SideReading {
  rotation: number;
  aspect: number;
  strength: number;
  upright: boolean;
}

export function sideReading(result: ScanOrientation | null, rotation: number, aspect: number, edited: boolean): SideReading {
  const upright = result?.upright != null;
  const strength = edited ? 4 : upright ? (result?.directionSource === 'text' ? 3 : 2) : result?.creaseQuarter != null ? 1 : 0;
  return { rotation, aspect, strength, upright: edited || upright };
}

const quarter = (angle: number) => ((Math.round(angle / 90) % 4) + 4) % 4;
const displayedAspect = (side: SideReading) => quarter(side.rotation) % 2 ? 1 / side.aspect : side.aspect;

// Both faces have the same physical dimensions. Select the matching axis,
// retaining this scan's own deskew and any independent reading-direction cue.
export function pairedRotation(side: SideReading, peer: SideReading, preferPeerOnTie: boolean) {
  if (!peer.upright || side.strength > peer.strength ||
      (side.strength === peer.strength && (!preferPeerOnTie || side.strength >= 3))) return null;
  const aspect = displayedAspect(side), reference = displayedAspect(peer);
  if (!(aspect > 0 && reference > 0)) return null;
  const same = Math.abs(Math.log(aspect / reference));
  const turned = Math.abs(Math.log(1 / aspect / reference));
  if (Math.min(same, turned) > .16 || Math.abs(same - turned) < .18) return null;
  const current = quarter(side.rotation), other = quarter(peer.rotation);
  const axis = (current + Number(turned < same)) % 2;
  if (side.upright && current % 2 === axis) return null;
  const target = other % 2 === axis ? other : current % 2 === axis ? current : (current + 1) % 4;
  const tilt = side.rotation - Math.round(side.rotation / 90) * 90;
  return target * 90 + tilt;
}
