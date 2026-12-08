import { suggestScanRotation, type RefineCrop } from '@/lib/cropFeedback';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CropRegion } from '@/components/PanelCropper/types';
import { Button } from '@/components/ui/button';
import { levelOuterCrop, rotateCrop, scanPaperTilt } from '@/lib/scanAlignment';

import { orientationQuarter } from '@/lib/scanOrientation';
import { checkOrientation } from '@/lib/scanOrientationQueue';

interface Props {
  refine: RefineCrop;
  scanId: string;
  autoEnabled: boolean;
  pairedAngle?: number;
  image: HTMLImageElement | null;
  rotation: number;
  region: CropRegion | null;
  lockedWidth: number | null;
  lockedHeight: number | null;
  onChange: (rotation: number, region: CropRegion | null) => void;
}

export function AutoStraighten({refine, scanId, autoEnabled, pairedAngle, image, rotation, region, lockedWidth, lockedHeight, onChange}: Props) {
  const active = useRef<{
    image: HTMLImageElement;
    angle: number;
    crop: CropRegion | null;
    lockedWidth: number | null;
    lockedHeight: number | null;
    automatic: boolean;
  }>();
  const attempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [last, setLast] = useState<{angle: number; crop: CropRegion | null; after: number; afterCrop: CropRegion | null; detail: string}>();
  const canUndo = last && last.after === rotation && last.afterCrop === region;
  const align = useCallback(async (retry = false) => {
    if (!image || active.current) return;
    attempted.current = true;
    const request = { image, angle: rotation, crop: region, lockedWidth, lockedHeight, automatic: !retry };
    active.current = request;
    setBusy(true);
    setMessage('');

    // Both stages map from the original selection so rounding is applied only once.
    const apply = (target: number, detail: string) => {
      const delta = ((target - rotation + 540) % 360 + 360) % 360 - 180;
      let after = Math.round((rotation + delta) * 100) / 100;
      let crop = region ? rotateCrop(region, image, rotation, after, lockedWidth, lockedHeight) : null;
      if (crop) {
        const aligned = levelOuterCrop(image, crop, after, lockedWidth, lockedHeight);
        after = aligned.rotation;
        crop = aligned.region;
      }
      const learned = refine('straighten', null, after);
      if (crop && learned.rotation !== after) crop = rotateCrop(crop, image, after, learned.rotation, lockedWidth, lockedHeight);
      after = learned.rotation;
      if (Math.abs(after - request.angle) < .005 && crop?.x === request.crop?.x && crop?.y === request.crop?.y &&
          crop?.width === request.crop?.width && crop?.height === request.crop?.height) { setMessage(detail); return; }
      request.angle = after;
      request.crop = crop;
      setMessage('');
      setLast({angle: rotation, crop: region, after, afterCrop: crop, detail});
      onChange(after, crop);
    };

    try {
      const edgeTilt = scanPaperTilt(image);
      const currentQuarter = Math.round(rotation / 90) * 90;
      if (edgeTilt !== null) apply(currentQuarter - edgeTilt, 'Leveled the scan using the paper edges.');

      const result = await checkOrientation(scanId, image, retry);
      if (active.current !== request) return;
      const tilt = edgeTilt ?? result.tilt;
      const quarter = pairedAngle === undefined ? orientationQuarter(result, rotation) : Math.round(pairedAngle / 90) * 90;
      const target = quarter + (tilt === null ? rotation - currentQuarter : -tilt);
      const detail = result.upright !== null ? (tilt === null ? 'Reading direction checked. Use Straighten to set the tilt.' : 'Scan upright and level.')
        : result.creaseQuarter !== null ? 'Aligned the fold vertically. Check the reading direction.'
        : tilt !== null ? 'Leveled the scan. Check the reading direction.' : 'Could not determine the angle. Use Straighten to select an edge.';
      apply(suggestScanRotation(scanId, image, target).rotation, detail);
    } catch (err) {
      if (active.current === request) setMessage(err instanceof Error ? err.message : 'Could not analyze the scan.');
    } finally {
      if (active.current === request) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }, [refine, scanId, pairedAngle, image, rotation, region, lockedWidth, lockedHeight, onChange]);

  useLayoutEffect(() => () => { active.current = undefined; }, []);

  useLayoutEffect(() => {
    // Discard late orientation results after a manual edit or scan change.
    const request = active.current;
    if (request && (request.image !== image || request.angle !== rotation || request.crop !== region ||
        request.lockedWidth !== lockedWidth || request.lockedHeight !== lockedHeight || (request.automatic && !autoEnabled))) {
      active.current = undefined;
      setBusy(false);
      setMessage('');
    }
    if (image && autoEnabled && !attempted.current) {
      const timer = window.setTimeout(() => { void align(); }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [align, image, autoEnabled, rotation, region, lockedWidth, lockedHeight]);

  return <>
    <Button type="button" size="sm" variant="outline" disabled={!image || busy} onClick={() => void align(true)}>
      {busy ? 'Checking scan orientation…' : 'Auto-straighten & orient'}
    </Button>
    {(message || canUndo) && <div role="status" className="text-xs">{message || last?.detail}</div>}
    {canUndo && <Button type="button" size="sm" variant="ghost" onClick={() => {
      onChange(last.angle, last.crop);
      setLast(undefined);
      setMessage('');
    }}>Undo rotation</Button>}
  </>;
}
