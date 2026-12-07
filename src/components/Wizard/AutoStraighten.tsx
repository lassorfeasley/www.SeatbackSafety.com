import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CropRegion } from '@/components/PanelCropper/types';
import { Button } from '@/components/ui/button';
import { rotateCrop } from '@/lib/scanAlignment';

import { orientationQuarter } from '@/lib/scanOrientation';
import { checkOrientation } from '@/lib/scanOrientationQueue';

interface Props {
  scanId: string;
  autoEnabled: boolean;
  image: HTMLImageElement | null;
  rotation: number;
  region: CropRegion | null;
  lockedWidth: number | null;
  lockedHeight: number | null;
  onChange: (rotation: number, region: CropRegion | null) => void;
}

export function AutoStraighten({scanId, autoEnabled, image, rotation, region, lockedWidth, lockedHeight, onChange}: Props) {
  const active = useRef<AbortController>();
  const attempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [last, setLast] = useState<{angle: number; crop: CropRegion | null; after: number; afterCrop: CropRegion | null; detail: string}>();
  const canUndo = last && last.after === rotation && last.afterCrop === region;
  const align = useCallback(async (retry = false) => {
    if (!image || active.current) return;
    attempted.current = true;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setMessage('');
    try {
      controller.signal.throwIfAborted();
      const result = await checkOrientation(scanId, image, retry);
      controller.signal.throwIfAborted();
      const { upright, tilt, creaseQuarter } = result;
      const currentQuarter = Math.round(rotation / 90) * 90;
      const target = orientationQuarter(result, rotation) + (tilt === null ? rotation - currentQuarter : -tilt);
      const delta = ((target - rotation + 540) % 360 + 360) % 360 - 180;
      const detail = creaseQuarter !== null ? 'Aligned the fold vertically.' : upright === null ? 'Reading direction unclear. Check the orientation.' :
        tilt === null ? 'Reading direction checked. Use the two-point tool to check the tilt.' : 'Scan upright and level.';
      if (Math.abs(delta) < .04) { setMessage(detail); return; }
      const after = Math.round((rotation + delta) * 100) / 100;
      const crop = region ? rotateCrop(region, image, rotation, after, lockedWidth, lockedHeight) : null;
      setLast({angle: rotation, crop: region, after, afterCrop: crop, detail});
      onChange(after, crop);
    } catch (err) {
      if (!controller.signal.aborted) setMessage(err instanceof Error ? err.message : 'Could not analyze the scan.');
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }, [scanId, image, rotation, region, lockedWidth, lockedHeight, onChange]);

  useLayoutEffect(() => {
    setBusy(false);
    setMessage('');
    // Defer until panel selection and its initial crop have settled. The parent
    // keys this control by panel, side and scan, so Undo never triggers a rerun.
    const timer = image && autoEnabled && !attempted.current
      ? window.setTimeout(() => { void align(); }, 0) : undefined;
    return () => {
      window.clearTimeout(timer);
      active.current?.abort();
      active.current = undefined;
    };
  }, [align, image, autoEnabled]);

  return <>
    <Button type="button" size="sm" variant="outline" disabled={!image || busy} onClick={() => void align(true)}>
      {busy ? 'Checking scan orientation…' : 'Auto-straighten & orient'}
    </Button>
    {(message || canUndo) && <div role="status" className="text-xs">{message || last?.detail}</div>}
    {canUndo && <Button type="button" size="sm" variant="ghost" onClick={() => {
      onChange(last.angle, last.crop);
      setLast(undefined);
    }}>Undo rotation</Button>}
  </>;
}
