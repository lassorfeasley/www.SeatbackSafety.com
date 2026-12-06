import type { PanelSlot } from './types';

type Face = Pick<PanelSlot, 'panelIndex' | 'side'>;

export function nextUncroppedFace(
  panelCount: number,
  isBooklet: boolean,
  slots: Pick<PanelSlot, 'panelIndex' | 'side' | 'cropRegion'>[],
  current?: Face,
): Face | null {
  const order: Face[] = [];
  for (const side of ['front', 'back'] as const) {
    for (let column = 0; column < panelCount; column++) {
      // The fold-out's reverse row is mirrored when the sheet is turned over.
      const panelIndex = side === 'back' && !isBooklet ? panelCount - 1 - column : column;
      order.push({ panelIndex, side });
    }
  }
  const currentIndex = order.findIndex(face => face.side === current?.side && face.panelIndex === current.panelIndex);
  const remaining = [...order.slice(currentIndex + 1), ...order.slice(0, Math.max(0, currentIndex))];
  return remaining.find(face => !slots.some(slot =>
    slot.panelIndex === face.panelIndex && slot.side === face.side && slot.cropRegion
  )) ?? null;
}

export function outerPanelSide(panelCount: number, isBooklet: boolean, face: Face) {
  if (panelCount <= 1) return null;
  if (isBooklet) {
    // Each open spread pairs the back of one leaf with the front of the next.
    if (face.side === 'back' && face.panelIndex < panelCount - 1) return 'left';
    if (face.side === 'front' && face.panelIndex > 0) return 'right';
    return null;
  }
  const column = face.side === 'front' ? face.panelIndex : panelCount - 1 - face.panelIndex;
  if (column === 0) return 'left';
  if (column === panelCount - 1) return 'right';
  return null;
}
