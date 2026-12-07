import { useEffect, useRef, useState } from 'react';
import { proposeAssignedPanels } from '@/lib/autoPanels';
import type { LibraryImage, PanelSlot } from './types';

interface Props {
  assignments: { face: number; imageId: string }[];
  images: LibraryImage[];
  slots: PanelSlot[];
  panelCount: number;
  isBooklet: boolean;
  onReview?: () => void;
  onCrops: (slots: PanelSlot[], originals: PanelSlot[]) => void;
}

export function AssignedPanelCrops(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState('');
  const [finished, setFinished] = useState(false);
  const assigned = new Set(props.assignments.map(a => a.face));
  const pending = props.slots.filter(s => !s.cropRegion && !s.dirty && assigned.has((s.panelIndex + 1) * (s.side === 'front' ? 1 : -1)));

  // The parent keys this job by the full assignment map. Orientation previews
  // and incremental crop results can re-render the wizard during a request.
  useEffect(() => {
    const { assignments, images, slots, panelCount, isBooklet, onCrops } = latest.current;
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      const missing = new Set(slots.filter(s => !s.cropRegion && !s.dirty)
        .map(s => (s.panelIndex + 1) * (s.side === 'front' ? 1 : -1)));
      if (!assignments.some(a => missing.has(a.face))) return;
      setFinished(false);
      await proposeAssignedPanels(images, assignments, missing, panelCount, isBooklet, signal,
        setProgress, proposals => onCrops(proposals, slots)).catch(() => {});
      if (!signal.aborted) {
        setProgress('');
        setFinished(true);
      }
    }
    const timer = window.setTimeout(() => { void run(); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt]);

  if (!finished && !progress) return null;
  return <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
    <span role="status">{progress || (pending.length
      ? `${pending.length} ${pending.length === 1 ? 'face still needs a crop' : 'faces still need crops'}.`
      : 'Assigned crops are ready to review.')}</span>
    {finished && props.onReview && <button className="underline" onClick={props.onReview}>Review all faces</button>}
    {finished && pending.some(slot => !slot.dirty) &&
      <button className="underline" onClick={() => setAttempt(n => n + 1)}>Retry missing crops</button>}
  </div>;
}
