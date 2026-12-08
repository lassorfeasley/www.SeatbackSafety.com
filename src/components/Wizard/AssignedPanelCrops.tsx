import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { oppositeScans } from '@/lib/pairedOrientation';
import { proposeAssignedPanels } from '@/lib/autoPanels';
import type { LibraryImage, PanelSlot } from './types';

interface Props {
  matchingSizes: boolean;
  assignments: { face: number; imageId: string }[];
  images: LibraryImage[];
  slots: PanelSlot[];
  panelCount: number;
  isBooklet: boolean;
  layoutKey: string | null;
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
  const peers = oppositeScans(props.images, props.assignments);
  const assignedSlots = props.slots.filter(s => assigned.has((s.panelIndex + 1) * (s.side === 'front' ? 1 : -1)));
  const count = assignedSlots.filter(s => s.cropRegion).length;
  const pending = assignedSlots.filter(s => !s.cropRegion && !s.dirty && !s.sizeCandidate);
  const previousDirection = (s: PanelSlot) => !!(s.imageId && s.suggestion && peers.has(s.imageId) &&
    s.orientationPeer !== peers.get(s.imageId));
  const { layoutKey } = props;
  const outdated = (slot: PanelSlot) => !!(layoutKey && slot.suggestion && slot.foldoutLayout !== layoutKey);
  const needsLayout = assignedSlots.some(outdated);
  const unplaced = assignedSlots.filter(s => s.foldoutLayout && s.suggestion && !s.cropRegion && !s.sizeCandidate);
  const retry = pending.length > 0 || assignedSlots.some(previousDirection) || needsLayout;
  const sizeConflicts = assignedSlots.filter(s => s.sizeCandidate);
  const canRetryLayout = !!layoutKey && (needsLayout || unplaced.length > 0 || sizeConflicts.some(s => s.suggestion));
  const editingFoldout = !!(layoutKey && props.onReview);
  const deferred = editingFoldout && (retry || canRetryLayout);
  const inferredSides = new Set(assignedSlots.filter(s => s.inferredOrientation && s.suggestion).map(s => s.side));
  const directionHint = inferredSides.size === 1
    ? ` Check the reading direction on the ${[...inferredSides][0]}.`
    : inferredSides.size ? ' Check reading direction on both sides.' : ' Review the crops before continuing.';

  // The parent keys this job by the full assignment map. Orientation previews
  // and incremental crop results can re-render the wizard during a request.
  useEffect(() => {
    const { assignments, images, slots, panelCount, isBooklet, onCrops } = latest.current;
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      const missing = new Set(slots.filter(s => (!s.cropRegion && !s.dirty && !s.sizeCandidate) ||
          previousDirection(s) || outdated(s) || (attempt > 0 && layoutKey && !s.cropRegion && s.suggestion))
        .map(s => (s.panelIndex + 1) * (s.side === 'front' ? 1 : -1)));
      if (editingFoldout || !assignments.some(a => missing.has(a.face))) {
        setFinished(true);
        setProgress('');
        return;
      }
      setFinished(false);
      await proposeAssignedPanels(images, assignments, missing, panelCount, isBooklet, signal,
        setProgress, proposals => onCrops(proposals, slots), slots).catch(() => {});
      if (!signal.aborted) {
        setProgress('');
        setFinished(true);
      }
    }
    const timer = window.setTimeout(() => { void run(); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, props.panelCount, props.isBooklet, layoutKey, editingFoldout]);

  const incomplete = finished && (sizeConflicts.length > 0 || count < assignedSlots.length || retry);
  const running = !finished || props.matchingSizes;
  const Icon = running ? Loader2 : incomplete ? AlertCircle : CheckCircle2;
  const title = deferred ? 'Editing a face' : running ? 'Auto tools running' : incomplete ? 'Auto tools finished with items to review' : 'Auto tools finished';
  const detail = deferred ? 'Return to panel review to check the layout.' : props.matchingSizes ? 'Matching front and back crop sizes…' : !finished ? progress || 'Preparing scans…' : sizeConflicts.length
    ? `Could not match front and back sizes on ${sizeConflicts.length === 1 ? 'panel' : 'panels'} ${sizeConflicts.map(p => p.panelIndex + 1).join(', ')}.`
    : unplaced.length ? `Could not locate matching folds for ${unplaced.map(s => `${s.side} ${s.panelIndex + 1}`).join(', ')}. Select a face to place its crop.`
    : count < assignedSlots.length
    ? `${assignedSlots.length - count} assigned ${assignedSlots.length - count === 1 ? 'face still needs' : 'faces still need'} a crop.`
    : needsLayout ? 'The panel layout still needs checking.' : retry ? 'Orientation still needs checking.'
    : `${count} of ${assignedSlots.length} assigned faces cropped.${directionHint}`;
  return <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm ${running
    ? 'bg-blue-50 text-blue-950' : incomplete ? 'bg-amber-50 text-amber-950' : 'bg-emerald-50 text-emerald-950'}`}>
    <Icon aria-hidden="true" size={19} className={!running ? 'shrink-0' : 'shrink-0 motion-safe:animate-spin'} />
    <div role="status" aria-live="polite" aria-atomic="true" className="min-w-0 flex-1">
      <strong className="font-semibold">{title}</strong><span className="ml-2">{detail}</span>
    </div>
    {finished && props.onReview && <button className="underline" onClick={props.onReview}>Review all faces</button>}
    {finished && !editingFoldout && (retry || canRetryLayout) && <button className="underline" onClick={() => setAttempt(n => n + 1)}>
      {canRetryLayout ? 'Retry panel layout' : pending.length ? 'Retry missing crops' : 'Retry orientation'}</button>}
  </div>;
}
