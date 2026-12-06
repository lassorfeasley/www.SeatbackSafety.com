import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { Panel } from '@/components/FoldEditor/types';
import type { PanelDraft } from '@/lib/autoPanels';
import type { ScanInfo } from '@/lib/safetyCardService';

interface Props {
  draft: PanelDraft;
  saved: Panel[];
  scans: ScanInfo[];
  onClose: () => void;
}

export function PanelDraftComparison({ draft, saved, scans, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const count = Math.max(draft.count, ...saved.map(p => p.panel_index + 1));
  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Compare panel crops"
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(95vw,72rem)] max-w-none rounded-xl bg-background p-0 text-foreground backdrop:bg-black/50">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b bg-background p-4">
        <div>
          <h2 className="text-lg font-semibold">Compare panel crops</h2>
          <p className="text-sm text-muted-foreground">{scans.length} original scans · {draft.slots.length} proposed faces · {saved.length} saved faces</p>
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
      </header>
      <div className="space-y-5 p-4">
        <details><summary className="cursor-pointer text-sm font-medium">Original scans</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {scans.map((s, i) => s.url && <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="text-xs">
              <img src={s.thumbnailUrl || s.url} loading="lazy" className="h-24 w-28 rounded border object-contain" alt={`Original scan ${i + 1}`} />Scan {i + 1}
            </a>)}
          </div>
        </details>
        {(['front', 'back'] as const).map(side => <section key={side}>
          <h3 className="mb-2 font-semibold capitalize">{side}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {Array.from({ length: count }, (_, index) => {
              const ai = draft.slots.find(s => s.side === side && s.panelIndex === index);
              const archived = saved.find(s => s.side === side && s.panel_index === index);
              const scanIndex = scans.findIndex(s => s.id === ai?.imageId);
              return <article key={index} className="rounded-lg border p-3">
                <h4 className="mb-2 text-sm font-medium">Panel {index + 1}</h4>
                <div className="grid grid-cols-2 gap-2">
                  <figure><figcaption className="text-xs text-muted-foreground">AI proposal</figcaption>
                    {ai?.thumbnailUrl ? <img src={ai.thumbnailUrl} className="h-44 w-full object-contain" alt={`Proposed ${side} ${index + 1}`} /> : <p className="py-10 text-sm">No proposal</p>}
                  </figure>
                  <figure><figcaption className="text-xs text-muted-foreground">Saved crop</figcaption>
                    {archived?.thumbnail_url ? <img src={archived.thumbnail_url} className="h-44 w-full object-contain" alt={`Saved ${side} ${index + 1}`} /> : <p className="py-10 text-sm">No saved preview</p>}
                  </figure>
                </div>
                {ai && <p className="mt-1 text-xs text-muted-foreground">Scan {scanIndex + 1} · {ai.rotation.toFixed(1)}° rotation{ai.suggestion === 'uncertain' && ' · Check placement'}</p>}
              </article>;
            })}
          </div>
        </section>)}
      </div>
    </dialog>
  );
}
