import type { CoverDesignation, Crease } from '../FoldEditor/types';

interface FoldLayout {
  cover: CoverDesignation;
  pivotIndex: number | null;
  creases: Crease[];
}

export const folderPreset: FoldLayout = {
  cover: { side: 'front', spreadIndex: 2 },
  pivotIndex: 1,
  creases: [
    { between_panel: 0, side: 'front', fold_direction: 'forward', unfold_sequence: 1 },
    { between_panel: 1, side: 'front', fold_direction: 'forward', unfold_sequence: 0 },
    { between_panel: 0, side: 'back', fold_direction: 'backward', unfold_sequence: 1 },
    { between_panel: 1, side: 'back', fold_direction: 'backward', unfold_sequence: 0 },
  ],
};

export function isTrifold(panelCount: number, isBooklet: boolean) {
  return panelCount === 3 && !isBooklet;
}

export function matchesFolder({ cover, pivotIndex, creases }: FoldLayout) {
  return cover.side === folderPreset.cover.side && cover.spreadIndex === folderPreset.cover.spreadIndex &&
    (pivotIndex ?? 1) === folderPreset.pivotIndex && creases.length === folderPreset.creases.length &&
    folderPreset.creases.every(expected => creases.some(actual =>
      actual.side === expected.side && actual.between_panel === expected.between_panel &&
      actual.fold_direction === expected.fold_direction && actual.unfold_sequence === expected.unfold_sequence));
}
