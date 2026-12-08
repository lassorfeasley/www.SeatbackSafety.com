import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { nameWithFaces } from '@/lib/scanFaces';
import { supabase } from '@/lib/supabase';
import type { ScanInfo } from '@/lib/safetyCardService';

interface Props {
  cardId: string;
  scans: ScanInfo[];
  panelCount: number;
  booklet: boolean;
  onAssigned: (id: string, filename: string) => void;
}

// The parent keys the form by scan ID so each scan starts with an empty selection.
export function ScanFaceAssignment({ cardId, scans, panelCount, booklet, onAssigned }: Props) {
  const scan = scans[0];
  const [faces, setFaces] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const numbers = Array.from({ length: panelCount }, (_, i) => i + 1);
  async function save() {
    if (!faces.length || saving) return;
    setSaving(true);
    setError('');
    try {
      const filename = nameWithFaces(scan.original_filename || 'Scan', faces);
      let update = supabase.from('card_scans').update({ original_filename: filename }).eq('card_id', cardId).eq('id', scan.id);
      update = scan.original_filename === null ? update.is('original_filename', null) : update.eq('original_filename', scan.original_filename);
      const result = await update.select('id').single();
      if (result.error) throw new Error('Could not save the assignment. Retry, or reload if this scan changed in another window.');
      onAssigned(scan.id, filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the assignment.');
    } finally { setSaving(false); }
  }
  return <section aria-label="Assign scan to panels" className="max-h-[70dvh] overflow-auto border-b p-4">
    <div className="mx-auto grid max-w-4xl gap-5 sm:grid-cols-2">
      {scan.url && <img src={scan.url} alt={scan.original_filename || 'Scan to assign'} className="max-h-72 w-full object-contain" />}
      <div className="min-w-0 space-y-3">
        <h2 className="text-lg font-semibold">Which panel faces are in this scan?</h2>
        <p className="break-words text-sm">{scan.original_filename || 'Unnamed scan'} · {scans.length} left to assign</p>
        <p className="text-sm text-muted-foreground">Select every face visible in the scan. At least one is required.</p>
        {(['Front', 'Back'] as const).map(side => <fieldset key={side} disabled={saving} className="flex flex-wrap gap-1">
          <legend className="mb-1 text-sm font-medium">{side}</legend>
          {(side === 'Back' && !booklet ? [...numbers].reverse() : numbers).map(n => {
            const face = side === 'Back' ? -n : n;
            return <Button type="button" size="sm" key={n} aria-label={side + ' ' + n} aria-pressed={faces.includes(face)}
              variant={faces.includes(face) ? 'default' : 'outline'} onClick={() => setFaces(current =>
                current.includes(face) ? current.filter(f => f !== face) : [...current, face])}>{n}</Button>;
          })}
        </fieldset>)}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button disabled={saving || !faces.length} onClick={save}>{saving ? 'Saving…' : 'Save assignment'}</Button>
      </div>
    </div>
  </section>;
}
