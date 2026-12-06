import { analyzeCardScans, type CardSuggestions } from './aiService';
import type { CardDetailData } from './safetyCardService';

export function intakeFaces(card: CardDetailData) {
  if (card.card_mode === 'unstructured') {
    return card.scans.map(scan => ({ id: scan.id, url: scan.url, label: scan.original_filename || 'Scan' }));
  }
  return card.panels.map(panel => ({ id: panel.id, url: card.displayUrls[panel.id] || panel.thumbnail_url,
    label: `${panel.side} ${panel.panel_index + 1}` }));
}

export async function analyzeIntakeFaces(faces: ReturnType<typeof intakeFaces>) {
  const urls = faces.map(face => {
    if (!face.url) throw new Error(`Still waiting for ${face.label}. Try analysis again.`);
    return face.url;
  });
  const combined: CardSuggestions = { airline: null, aircraft: [], languages: [], published_year: null,
    revision: null, suggested_title: null };
  async function read(batch: string[]) {
    const result = await analyzeCardScans(batch, { resizeForAi: true, orderedFaces: true });
    if (!result.suggestions) throw new Error(result.error || 'Card analysis failed.');
    return result.suggestions;
  }
  const candidates: number[] = [];
  for (let start = 0; start < urls.length; start += 8) {
    const batch = urls.slice(start, start + 8);
    const data = await read(batch);
    for (const field of ['airline', 'revision', 'suggested_title'] as const) combined[field] ??= data[field];
    combined.published_year ??= data.published_year;
    for (const lang of data.languages || []) if (!combined.languages.includes(lang)) combined.languages.push(lang);
    for (const aircraft of data.aircraft || []) {
      if (!combined.aircraft.some(a => a.model === aircraft.model && a.variant === aircraft.variant &&
        a.manufacturer === aircraft.manufacturer)) combined.aircraft.push(aircraft);
    }
    const index = Number(data.cover_image) - 1;
    if (Number.isInteger(index) && index >= 0 && index < batch.length) candidates.push(start + index);
  }
  while (candidates.length > 1) {
    const group = candidates.splice(0, 8);
    const result = await read(group.map(index => urls[index]));
    const winner = group[Number(result.cover_image) - 1];
    if (winner !== undefined) candidates.push(winner);
  }
  return { metadata: combined, coverId: faces[candidates[0]]?.id ?? null };
}
