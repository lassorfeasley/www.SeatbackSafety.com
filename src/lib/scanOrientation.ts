import { panelGeometry } from './panelGeometry.ts';

export interface Reading {
  degrees: number;
  score: number;
  lines: number;
}

export function readingLineScore(words: { text: string; confidence: number }[]) {
  let score = 0;
  for (const { text, confidence } of words) {
    if (confidence < 72) continue;
    const token = text.trim().replace(/^[([#]+|[).:\]]+$/g, '');
    let weight = 0;
    // Step numbers can be the only recognizable labels on an illustrated card.
    // Symmetric digits and the reversible 6/9 pair give little directional evidence.
    if (/^\d{1,4}$/.test(token) && /[23457]/.test(token)) weight = 3 + token.length;
    else if (/^[a-z]{3,}$/i.test(token)) weight = Math.min(token.length, 8);
    score += weight * (confidence - 60) / 40;
  }
  // A sideways heading should not outweigh several lines of body text.
  return Math.min(8, score);
}

export interface ScanOrientation {
  directionSource?: 'text' | 'vision';
  paperAspect?: number;
  dimensions?: { width: number; height: number };
  upright: number | null;
  tilt: number | null;
  creaseQuarter: number | null;
}

// A crease determines the axis. If its two ends look alike, keep the
// current half-turn when possible; a horizontal fold needs one quarter-turn.
export function orientationQuarter(result: ScanOrientation, currentRotation: number) {
  const quarter = Math.round(currentRotation / 90) * 90;
  if (result.upright !== null) return result.upright;
  if (result.creaseQuarter === null || ((quarter % 180) + 180) % 180 === result.creaseQuarter) return quarter;
  return quarter + 90;
}

export function confidentReading(readings: Reading[], creaseQuarter: number | null = null) {
  const [best, second] = readings.filter(r => creaseQuarter === null || r.degrees % 180 === creaseQuarter).sort((a, b) => b.score - a.score);
  return best && second && best.lines >= 2 && best.score >= 9 && best.score >= second.score * 1.65
    ? best.degrees : null;
}

// Each panel's corners are ordered as held by an upright reader. Require
// agreement across confident panels before rotating an entire scan.
export function visualOrientation(panels: unknown, width: number, height: number) {
  if (!Array.isArray(panels)) return null;
  const votes = new Set<number>();
  for (const panel of panels) {
    if (panel?.scan !== 1 || panel.uncertain !== false) continue;
    const fit = panelGeometry(panel.corners, width, height);
    if (!fit) continue;
    const quarter = Math.round(fit.rotation / 90) * 90;
    if (Math.abs(fit.rotation - quarter) > 15) continue;
    votes.add((quarter + 360) % 360);
  }
  return votes.size === 1 ? [...votes][0] : null;
}
