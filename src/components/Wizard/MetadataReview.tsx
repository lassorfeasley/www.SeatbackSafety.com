import { useEffect, useState } from 'react';
import type { CardSuggestions, AircraftSuggestion } from '@/lib/aiService';
import { createAirline, createManufacturer, createModel, createVariant } from '@/lib/lookupService';
import { updateCardMetadata, type CardDetailData } from '@/lib/safetyCardService';
import { Button } from '@/components/ui/button';

export const inputClass = 'mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
const emptyAircraft = { manufacturer: '', model: '', variant: '' };

export function MetadataReview({ card, suggestions, save }: {
  card: CardDetailData; suggestions?: CardSuggestions;
  save: (action: () => Promise<void>) => void;
}) {
  const defaults = {
    title: card.title ?? suggestions?.suggested_title ?? '', airline: card.airline_name ?? suggestions?.airline ?? '',
    languages: (card.languages.length ? card.languages : suggestions?.languages ?? []).join(', '),
    year: String(card.published_year ?? suggestions?.published_year ?? ''), revision: card.revision ?? suggestions?.revision ?? '',
    notes: card.notes ?? '',
    aircraft: card.aircraft.length ? card.aircraft.flatMap(a => (a.variants.length ? a.variants.map(v => v.name) : [a.variantName])
      .map(variant => ({ manufacturer: a.manufacturerName, model: a.modelName, variant }))) : suggestions?.aircraft || [],
  };
  const key = `intake-metadata-${card.id}`;
  const [edits, setEdits] = useState<Partial<typeof defaults>>(() => JSON.parse(sessionStorage.getItem(key) || '{}'));
  const fields = { ...defaults, ...edits };
  useEffect(() => { sessionStorage.setItem(key, JSON.stringify(edits)); }, [key, edits]);
  function changeAircraft(index: number, field: keyof AircraftSuggestion, value: string) {
    setEdits({ ...edits, aircraft: fields.aircraft.map((row, i) => i === index ? { ...row, [field]: value } : row) });
  }
  async function persist() {
    const aircraft = new Map<string, Set<string>>();
    for (const row of fields.aircraft) {
      if (!row.model?.trim() && !row.manufacturer?.trim() && !row.variant?.trim()) continue;
      if (!row.manufacturer?.trim() || !row.model?.trim()) throw new Error('Enter both manufacturer and model for each aircraft.');
      const make = await createManufacturer(row.manufacturer.trim());
      const model = await createModel(make.id, row.model.trim());
      const variants = aircraft.get(model.id) || new Set<string>();
      if (row.variant?.trim()) variants.add((await createVariant(model.id, row.variant.trim())).id);
      aircraft.set(model.id, variants);
    }
    const airline = fields.airline.trim() ? await createAirline(fields.airline.trim()) : null;
    const result = await updateCardMetadata(card.id, { title: fields.title.trim() || null, airlineId: airline?.id || null,
      publishedYear: fields.year ? Number(fields.year) : null, revision: fields.revision.trim() || null,
      notes: fields.notes.trim() || null, languages: [...new Set(fields.languages.split(',').map(l => l.trim()).filter(Boolean))],
      aircraft: [...aircraft].map(([modelId, ids]) => ({ modelId, variantIds: [...ids] })) });
    if (!result.success) throw new Error(result.error);
  }
  return <form onSubmit={e => { e.preventDefault(); save(persist); }} className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2">
      {([['title', 'Card title'], ['airline', 'Airline'], ['year', 'Publication year'], ['revision', 'Revision'],
        ['languages', 'Languages (comma-separated)'], ['notes', 'Notes']] as const).map(([key, label]) =>
        <label key={key}>{label}<input className={inputClass} value={fields[key]} type={key === 'year' ? 'number' : 'text'}
          onChange={e => setEdits({ ...edits, [key]: e.target.value })} /></label>)}
    </div>
    <fieldset className="space-y-2"><legend>Aircraft</legend>
      {fields.aircraft.map((row, index) => <div key={index} className="flex flex-wrap items-end gap-2">
        {(['manufacturer', 'model', 'variant'] as const).map(field => <label className="flex-1 text-xs capitalize" key={field}>
          {field}<input className={inputClass} value={row[field] || ''} onChange={e => changeAircraft(index, field, e.target.value)} /></label>)}
        <Button type="button" variant="ghost" onClick={() => setEdits({ ...edits, aircraft: fields.aircraft.filter((_, i) => i !== index) })}>Remove</Button>
      </div>)}
      <Button type="button" variant="outline" onClick={() => setEdits({ ...edits, aircraft: [...fields.aircraft, emptyAircraft] })}>Add aircraft</Button>
    </fieldset>
    <Button type="submit">Save metadata and continue</Button>
  </form>;
}
