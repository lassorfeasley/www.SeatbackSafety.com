// Signed panel numbers represent front (+) or back (-). Keep the label with
// the generated scan filename so downloads and archived originals carry it too.
export function scanFaceLabel(faces: number[]) {
  return [1, -1].map(sign => {
    const numbers = [...new Set(faces.filter(n => Number.isInteger(n) && n*sign >= 1 && n*sign <= 128)
      .map(Math.abs))].sort((a,b) => a-b);
    const ranges: string[] = [];
    for (let i = 0; i < numbers.length; i++) {
      const first = numbers[i];
      while (numbers[i+1] === numbers[i]+1) i++;
      ranges.push(first === numbers[i] ? String(first) : first+'-'+numbers[i]);
    }
    return ranges.length ? (sign === 1 ? 'Front ' : 'Back ') + ranges.join(',') : '';
  }).filter(Boolean).join('; ');
}

export function facesInScanName(name: string) {
  return / \[((?:Front|Back) [\d,;-]+(?:; Back [\d,-]+)?)\](?:\.[^.]+)?$/i.exec(name)?.[1];
}

function tagsInScan(name: string) {
  const faces: number[] = [];
  const label = facesInScanName(name);
  if (!label) return faces;
  for (const side of label.split('; ')) {
    const [direction, numbers] = side.split(' ');
    for (const range of numbers.split(',')) {
      const [first, last = first] = range.split('-').map(Number);
      if (!(first >= 1 && last <= 128 && first <= last)) continue;
      for (let n = first; n <= last; n++) faces.push(direction.toLowerCase() === 'back' ? -n : n);
    }
  }
  return faces;
}

export function scanNeedsFaces(scan: { original_filename: string | null; hasSavedCrop?: boolean }, panelCount: number) {
  return !scan.hasSavedCrop && !tagsInScan(scan.original_filename ?? '').some(face => Math.abs(face) <= panelCount);
}

export function nameWithFaces(name: string, faces: number[]) {
  const label = scanFaceLabel(faces);
  if (!label) throw new Error('Select at least one panel face.');
  const base = name.replace(/ \[(?:Front|Back) [\d,;-]+(?:; Back [\d,-]+)?\](?=\.[^.]+$|$)/i, '');
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) + ' [' + label + ']' + base.slice(dot) : base + ' [' + label + ']';
}

// Combine saved panel crops with the face tags carried by approved source scans.
export function associatedScanFaces(names: (string | null)[], panels: { side: string; panel_index: number }[]) {
  const faces = new Set(panels.map(panel => (panel.side === 'back' ? -1 : 1) * (panel.panel_index + 1)));
  for (const name of names) for (const tag of tagsInScan(name ?? '')) faces.add(tag);
  return [...faces];
}

export function taggedScanForFace(images: { id: string; label: string; imageUrl: string }[],
  face: { panelIndex: number; side: string }) {
  const tag = (face.panelIndex + 1) * (face.side === 'back' ? -1 : 1);
  return images.find(image => image.imageUrl && tagsInScan(image.label).includes(tag))?.id ?? null;
}

// Keep the card's physical numbering when a single source contains only part
// of a spread, or the same scan supplies several faces.
export function assignedFaceScans(
  images: { id: string; label: string; imageUrl: string }[],
  slots: { panelIndex: number; side: 'front' | 'back'; imageId: string | null }[],
) {
  const assignments: { face: number; imageId: string }[] = [];
  for (const slot of slots) {
    const id = slot.imageId ?? taggedScanForFace(images, slot);
    if (!id || !images.some(img => img.id === id && img.imageUrl)) continue;
    assignments.push({ face: (slot.panelIndex + 1) * (slot.side === 'front' ? 1 : -1), imageId: id });
  }
  return assignments.length ? assignments : null;
}

export function placeTaggedScans<T extends { panelIndex: number; side: 'front' | 'back'; imageId: string | null; dirty?: boolean }>(
  images: Parameters<typeof taggedScanForFace>[0], slots: T[],
) {
  return slots.map(slot => {
    if (slot.imageId || slot.dirty) return slot;
    const imageId = taggedScanForFace(images, slot);
    return imageId ? { ...slot, imageId } : slot;
  });
}
