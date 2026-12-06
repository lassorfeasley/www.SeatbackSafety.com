import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';

import { hostedScan, hostedScannerAvailable } from '@/lib/hostedScanner';
import { checkOrientation, identifyCapturedFile } from '@/lib/scanOrientationQueue';

interface Props {
  panelCount?: number;
  associatedFaces: number[];
  booklet?: boolean;
  onScans: (files: FileList) => void | Promise<void>;
  disabled?: boolean;
}

export function ScanFromDevice({ onScans, disabled, associatedFaces, panelCount = 1, booklet = false }: Props) {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => () => active.current?.abort(), []);

  const local = import.meta.env.DEV && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  if ((!local && !hostedScannerAvailable) || !navigator.userAgent.includes('Mac') || navigator.maxTouchPoints > 1) return null;

  async function capture() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setStatus('Review and approve each side in the Mac scanner window, then choose Add scans to card.');
    const batchId = crypto.randomUUID();
    const headers = { 'X-Seatback-Scan': '1', 'X-Associated-Faces': associatedFaces.join(','), 'X-Scan-Batch': batchId, 'X-Panel-Count': String(panelCount), 'X-Booklet': booklet ? '1' : '0' };
    const pageIds: string[] = [];
    const pageId = (index: number) => pageIds[index] ?? (pageIds[index] = crypto.randomUUID());
    let finished = false;
    let timer: number | undefined;
    let index = 0;
    async function collectPreview() {
      try {
        const response = await fetch('/__seatback/scanner/orientation/' + (index + 1), {method: 'POST', headers, signal: controller.signal});
        if (response.status === 200 && response.headers.get('content-type')?.includes('image/jpeg')) {
          const preview = await response.blob();
          if (!finished && !controller.signal.aborted) void checkOrientation(pageId(index++), preview).catch(() => {});
        }
      } catch { /* The completed batch also queues any remaining scans. */ }
      if (!finished && !controller.signal.aborted) timer = window.setTimeout(collectPreview, 1000);
    }
    try {
      let pages: FormDataEntryValue[];
      if (local) {
        timer = window.setTimeout(collectPreview, 1000);
        const response = await fetch('/__seatback/scanner', { method: 'POST', headers, signal: controller.signal });
        finished = true;
        window.clearTimeout(timer);
        if (response.status === 204) { setStatus('Scan cancelled.'); return; }
        if (!response.ok) throw new Error(await response.text() || 'Could not open the scanner.');
        pages = (await response.formData()).getAll('scan');
      } else {
        pages = await hostedScan(batchId, panelCount, booklet, associatedFaces, controller.signal, (i, blob) => {
          void checkOrientation(pageId(i), blob).catch(() => {});
        });
        if (!pages.length) { setStatus('Scan cancelled.'); return; }
      }
      const transfer = new DataTransfer();
      for (const page of pages) {
        if (page instanceof File) transfer.items.add(page);
      }
      if (!transfer.files.length) throw new Error('The scanner returned no images.');
      controller.signal.throwIfAborted();
      setStatus('');
      Array.from(transfer.files).forEach((file, i) => {
        identifyCapturedFile(file, pageId(i));
        void checkOrientation(pageId(i), file).catch(() => {});
      });
      await onScans(transfer.files);
    } catch (err) {
      if (!controller.signal.aborted) setStatus(err instanceof Error ? err.message : 'Could not import scans.');
    } finally {
      finished = true;
      window.clearTimeout(timer);
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="my-2 flex flex-wrap items-center gap-2">
    <Button type="button" variant="outline" size="sm" disabled={busy || disabled} onClick={capture}>
      <ScanLine className="mr-2 h-4 w-4" />Scan from device
    </Button>
    {!local && status.includes('Install it') && <a className="text-xs underline" target="_blank" rel="noreferrer"
      href="https://github.com/lassorfeasley/www.SeatbackSafety.com/blob/main/ops/scanner/README.md">Mac helper setup</a>}
    <span role="status" className="text-xs text-muted-foreground">{status}</span>
  </div>;
}
