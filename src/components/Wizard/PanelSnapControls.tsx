import type { RefineCrop } from '@/lib/cropFeedback';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CropRegion } from '@/components/PanelCropper/types';
import { Button } from '@/components/ui/button';
import { useFirstCropSnap } from './useFirstCropSnap';
import { snapPanel } from '@/lib/snapPanel';
import { guidedPanelSnap, type PanelSnapContext } from '@/lib/panelSnapVision';

interface Props {
  refine: RefineCrop;
  context: PanelSnapContext;
  outerSide: 'left' | 'right' | null;
  autoSnap: boolean;
  image: HTMLImageElement | null;
  region: CropRegion | null;
  rotation: number;
  width: number | null;
  height: number | null;
  onChange: (region: CropRegion, rotation: number) => void;
}

export function PanelSnapControls({refine,  context, outerSide, autoSnap, image, region, rotation, width, height, onChange }: Props) {
  const [choices, setChoices] = useState<{ left: CropRegion; right: CropRegion } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [undo, setUndo] = useState<{ before: CropRegion; angle: number; after: CropRegion; appliedAngle: number; message: string }>();
  const canUndo = undo && undo.after === region && undo.appliedAngle === rotation;
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setFeedback('');
    setChoices(null);
    return () => request.current?.abort();
  }, [region, rotation, image, width, height, context.panelCount, context.isBooklet, context.isCover, context.slots]);

  async function snap() {
    if (!region || !image) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFeedback('Checking panel edges and folds…');
    setChoices(null);
    try {
      let result;
      try {
        const proposed = await guidedPanelSnap(image, region, rotation, width, height, context, controller.signal);
        if (controller.signal.aborted) return;
        if (!proposed) {
          setFeedback('The fold or paper edge is unclear. Adjust the crop manually.');
          return;
        }
        result = { region: proposed, rotation, choices: null, alignmentMessage: 'Aligned to the panel boundaries. Review before saving.' };
      } catch {
        if (controller.signal.aborted) return;
        result = snapPanel(image, region, rotation, { width, height }, outerSide);
        result.alignmentMessage = 'Vision unavailable. ' + (result.alignmentMessage || 'Used local edge detection. Review before saving.');
      }
      if (result.choices) {
        setChoices(result.choices);
        setFeedback('The box straddles a possible fold. Which panel do you want?');
        return;
      }
      const learned = refine('snap', result.region, result.rotation);
      const adjusted = learned.region;
      if (adjusted.x === region.x && adjusted.y === region.y && adjusted.width === region.width &&
          adjusted.height === region.height && Math.abs(learned.rotation - rotation) < .001) {
        setFeedback(result.alignmentMessage || 'The proposed crop matches your selection.');
        return;
      }
      setUndo({ before: region, angle: rotation, after: adjusted, appliedAngle: learned.rotation,
        message: result.alignmentMessage || 'Snapped to scan edges. Review before saving.' });
      onChange(adjusted, learned.rotation);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not snap this panel.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  useFirstCropSnap(autoSnap && !!image, snap);

  return <section className="flex flex-col gap-2 border-b p-4" aria-label="Refine panel selection">
    <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Panel edges</span>
    {!region && <p className="text-xs text-muted-foreground">Draw a crop near the panel edges. The first crop snaps automatically.</p>}
    <Button type="button" variant="outline" size="sm" disabled={!region || !image || busy} onClick={snap}>Snap to edges</Button>
    <div role="status" className="text-xs">{feedback || (canUndo ? undo.message : '')}</div>
    {choices && region && <div className="flex flex-col gap-1">
      {(['left', 'right'] as const).map(side => (
        <Button key={side} type="button" variant="outline" size="sm" onClick={() => {
          const { region: after, rotation: appliedAngle } = refine('snap', choices[side], rotation);
          setUndo({ before: region, angle: rotation, after, appliedAngle, message: 'Aligned to the selected side of the fold. Review before saving.' });
          onChange(after, appliedAngle);
        }}>Use panel {side} of fold</Button>
      ))}
    </div>}
    {canUndo && <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(undo.before, undo.angle); setUndo(undefined); }}>Undo adjustment</Button>}
  </section>;
}
