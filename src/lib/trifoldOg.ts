import type { Panel, CoverDesignation, Crease } from '../components/FoldEditor/types';

export type SecondPanel = { panelId: string; offsetX: number };

export function trifoldSecondPanel(card: {
  panel_count: number | null; is_booklet: boolean; pivotIndex: number | null;
  panels: Panel[]; creases: Crease[]; cover: CoverDesignation; displayUrls: Record<string, string>;
}): SecondPanel | undefined {
  const { cover, panels, creases } = card;
  if (card.panel_count !== 3 || card.is_booklet || (card.pivotIndex ?? 1) !== 1 ||
      (cover.spreadIndex !== 0 && cover.spreadIndex !== 2)) return;
  const folds = creases.filter(c => c.side === cover.side);
  const coverHinge = cover.spreadIndex === 2 ? 1 : 0;
  if (folds.length !== 2 || !folds.every(c => c.fold_direction === 'forward') ||
      !folds.some(c => c.between_panel === coverHinge && c.unfold_sequence === 0) ||
      !folds.some(c => c.between_panel === 1-coverHinge && c.unfold_sequence === 1)) return;
  const face = (i: number) => panels.find(p => p.panel_index === i && p.side === cover.side);
  const outer = face(2-cover.spreadIndex);
  if (!outer || !(card.displayUrls[outer.id] || outer.thumbnail_url)) return;
  function aspect(i: number) {
    const p = face(i);
    return p?.width_px && p.height_px ? p.width_px / p.height_px : 0;
  }
  const front = aspect(cover.spreadIndex), behind = aspect(outer.panel_index), middle = aspect(1);
  // Normalize all scans to a common height. Ignore small crop differences,
  // and only compose two layers when the outer flaps overlap at closure.
  if (front <= 0 || behind <= 0 || middle < Math.max(front, behind) * 1.03 ||
      middle < front * 1.08 || middle >= front + behind) return;
  const revealRight = (cover.spreadIndex === 2) === (cover.side === 'front');
  return { panelId: outer.id, offsetX: (revealRight ? 1 : -1) * (2 * middle / (front + behind) - 1) };
}

// Coordinates are fractions of the square OG canvas.
export function foldedOgLayout(coverAspect: number, secondAspect: number, offset: number) {
  const shadow = 1 / 12;
  const shift = offset * (coverAspect + secondAspect) / 2;
  const low = Math.min(-coverAspect/2, shift-secondAspect/2);
  const high = Math.max(coverAspect/2, shift+secondAspect/2);
  const height = Math.min(.75, (1 - 2*shadow) / (high-low));
  const center = .5 - height * (high+low)/2;
  return { coverX: center - height*coverAspect/2, secondX: center + height*(shift-secondAspect/2),
    coverW: height*coverAspect, secondW: height*secondAspect, width: height*(high-low),
    left: center + height*low, top: (1 - height - shadow)/2, height, shadow };
}
