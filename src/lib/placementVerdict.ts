export type PlacementVerdict = 'ok' | 'printed-line' | 'clipped-border' | 'scan-bed' | 'unclear' | 'unavailable';

export interface PlacementReview {
  verdict: PlacementVerdict;
  edge?: 'top' | 'right' | 'bottom' | 'left';
}

export function readPlacementReview(reviews: unknown, face: number): PlacementReview {
  const matches = Array.isArray(reviews) ? reviews.filter(r => r?.face === face) : [];
  const item = matches.length === 1 ? matches[0] : null;
  if (!item || !['ok', 'printed-line', 'clipped-border', 'scan-bed', 'unclear'].includes(item.verdict)) {
    return { verdict: 'unavailable' };
  }
  return { verdict: item.verdict, edge: ['top','right','bottom','left'].includes(item.edge) ? item.edge : undefined };
}

export function placementMessage(review: PlacementReview) {
  const messages = {
    ok: 'AI checked the placement.',
    'printed-line': 'A printed line may have been picked as the fold.',
    'clipped-border': 'The crop may cut off the printed card border.',
    'scan-bed': 'The crop may include the scanner bed.',
    unclear: 'The physical boundary is unclear.',
    unavailable: 'AI placement review was unavailable.',
  };
  return messages[review.verdict] + (review.edge && review.verdict !== 'ok' ? ` Check the ${review.edge} edge.` : '');
}

export function needsPlacementCheck(slot: { suggestion?: string; placementReview?: PlacementReview; cropRegion: unknown }) {
  return !!slot.cropRegion && !!slot.suggestion && (slot.suggestion === 'uncertain' || slot.placementReview?.verdict !== 'ok');
}
