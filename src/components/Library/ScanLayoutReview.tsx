import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SafetyCardWizard } from '@/components/Wizard';
import { enforcePanelSizes } from '@/lib/pairedCropSize';
import { assignedFaceScans } from '@/lib/scanFaces';
import { proposeAssignedPanels, proposePanels, type PanelDraft } from '@/lib/autoPanels';
import type { ScanInfo } from '@/lib/safetyCardService';

import { PanelDraftComparison } from './PanelDraftComparison';
import type { Panel } from '@/components/FoldEditor/types';

interface Props {
  savedPanels: Panel[];
  panelCount: number;
  isBooklet: boolean;
  cardId: string;
  scans: ScanInfo[];
  autoStart: boolean;
  onSaved: () => void;
}

export function ScanLayoutReview({ cardId, scans, savedPanels, panelCount, isBooklet, autoStart, onSaved }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<PanelDraft | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [comparing, setComparing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (reviewing) dialog.current?.showModal();
  }, [reviewing]);
  // The parent keys this component by scan IDs. Refreshed signed URLs for the
  // same sources should not restart a billable request.
  const latestScans = useRef(scans);
  latestScans.current = scans;

  useEffect(() => {
    if (cancelled || (!autoStart && !attempt)) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      setError('');
      try {
        const images = latestScans.current.map(scan => {
          if (!scan.url) throw new Error('One or more original scans could not be opened.');
          return { id: scan.id, imageUrl: scan.url, rotation: 0, label: scan.original_filename ?? 'Scan',
            imageFile: null, imageDimensions: { width: scan.width_px, height: scan.height_px } };
        });
        const faces = Array.from({ length: panelCount }, (_, panelIndex) =>
          (['front', 'back'] as const).map(side => ({ panelIndex, side, imageId: null }))).flat();
        const assigned = assignedFaceScans(images, faces);
        let proposal: PanelDraft;
        if (assigned) {
          const slots: PanelDraft['slots'] = [];
          const requested = new Set(assigned.map(a => a.face));
          await proposeAssignedPanels(images, assigned, requested, panelCount, isBooklet, request.signal,
            setProgress, crops => slots.push(...crops));
          if (!slots.length) throw new Error('Could not locate the assigned faces. Retry or crop manually.');
          proposal = { slots, count: panelCount, booklet: isBooklet, cover: null };
        } else {
          proposal = await proposePanels(images, request.signal, setProgress);
        }
        if (!request.signal.aborted) {
          setDraft({ ...proposal, slots: enforcePanelSizes(proposal.slots) });
          if (autoStart) setReviewing(true);
        }
      } catch (err) {
        if (!request.signal.aborted) setError(err instanceof Error ? err.message : 'Could not analyze the scans.');
      } finally {
        if (!request.signal.aborted) setProgress('');
      }
    }, 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [attempt, panelCount, isBooklet, autoStart, cancelled]);

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-6 py-2" aria-label="Automatic scan layout">
      <p role="status" className="text-sm">
        {progress || error || (draft ? `${draft.slots.filter(s => s.cropRegion).length} panel faces ready for review` : 'Automatic scan layout')}
      </p>
      {progress ? <Button size="sm" variant="outline" onClick={() => { setCancelled(true); setProgress(''); }}>Cancel analysis</Button>
        : draft ? <div className="flex gap-2">
          {savedPanels.length > 0 && <Button size="sm" onClick={() => setComparing(true)}>Compare with saved crops</Button>}
          <Button size="sm" variant={savedPanels.length ? 'outline' : 'default'} onClick={() => setReviewing(true)}>Review panels</Button>
        </div>
        : <Button size="sm" variant="outline" onClick={() => { setCancelled(false); setAttempt(n => n + 1); }}>{error ? 'Retry analysis' : savedPanels.length ? 'Test original scans' : 'Suggest panel layout'}</Button>}
      {comparing && draft && <PanelDraftComparison saved={savedPanels} scans={scans} draft={draft} onClose={() => setComparing(false)} />}
      {reviewing && draft && (
        <dialog ref={dialog} className="fixed inset-0 m-0 h-dvh w-screen max-h-none max-w-none bg-background p-0 text-foreground" aria-label="Review panel layout" onCancel={e => e.preventDefault()}>
          <SafetyCardWizard editCardId={cardId} initialStep={3} panelDraft={draft}
            onBackToLibrary={() => setReviewing(false)}
            onSaveComplete={() => { setReviewing(false); setAttempt(0); setDraft(null); onSaved(); }} />
        </dialog>
      )}
    </section>
  );
}
