import type { RefineCrop } from '@/lib/cropFeedback';
import { useFirstCropSnap } from './useFirstCropSnap';
import { useState } from 'react';
import type { CropRegion } from '@/components/PanelCropper/types';
import { Button } from '@/components/ui/button';
import { panelGeometry } from '@/lib/panelGeometry';
import { scanPaperCorners } from '@/lib/scanAlignment';

interface Props {
  refine: RefineCrop;
  autoSnap: boolean;
  image: HTMLImageElement | null;
  rotation: number;
  region: CropRegion | null;
  width: number | null;
  height: number | null;
  onChange: (region: CropRegion | null, rotation: number) => void;
}

export function WholeCardFit({refine,  autoSnap, image, rotation, region, width, height, onChange }: Props) {
  const [message, setMessage] = useState('');
  const [undo, setUndo] = useState<{ before: CropRegion | null; angle: number; after: CropRegion; applied: number }>();

  function fit() {
    if (!image) return;
    try {
      const corners = scanPaperCorners(image);
      if (!corners) throw new Error('Could not identify all four card edges. Draw the crop manually.');
      // Start with the corner currently displayed at top left to preserve reading direction.
      const quarter = Math.round(rotation / 90);
      const start = ((-quarter % 4) + 4) % 4;
      const ordered = corners.slice(start).concat(corners.slice(0, start));
      const fit = panelGeometry(ordered, image.width, image.height);
      if (!fit) throw new Error('Could not fit the card outline. Draw the crop manually.');
      const w = width ?? fit.width, h = height ?? fit.height;
      if (Math.abs(w - fit.width) > fit.width * .02 || Math.abs(h - fit.height) > fit.height * .02) {
        throw new Error('The card outline differs from the locked crop size. Reset the lock to fit these edges.');
      }
      const radians = fit.rotation * Math.PI / 180;
      const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
      const maxX = Math.round(image.width * c + image.height * s) - w;
      const maxY = Math.round(image.width * s + image.height * c) - h;
      if (maxX < 0 || maxY < 0) throw new Error('The locked crop size exceeds the scan. Reset the lock to fit these edges.');
      const after = { ...region, id: region?.id ?? crypto.randomUUID(), width: w, height: h,
        x: Math.max(0, Math.min(maxX, Math.round(fit.x + (fit.width - w) / 2))),
        y: Math.max(0, Math.min(maxY, Math.round(fit.y + (fit.height - h) / 2))) };
      const learned = refine('fit', after, fit.rotation);
      setUndo({ before: region, angle: rotation, after: learned.region, applied: learned.rotation });
      setMessage('');
      onChange(learned.region, learned.rotation);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not read the scan.');
    }
  }

  useFirstCropSnap(autoSnap && !!image, fit);
  const canUndo = undo && undo.after === region && undo.applied === rotation;
  return <section className="flex flex-col gap-2 border-b p-4" aria-label="Card edges">
    <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Card edges</span>
    <Button type="button" size="sm" variant="outline" disabled={!image} onClick={fit}>Fit crop to card</Button>
    {(message || canUndo) && <p role="status" className="text-xs">{message || 'Fitted to the four outer edges. Review before saving.'}</p>}
    {canUndo && <Button type="button" size="sm" variant="ghost" onClick={() => {
      onChange(undo.before, undo.angle);
      setUndo(undefined);
      setMessage('');
    }}>Undo adjustment</Button>}
  </section>;
}
