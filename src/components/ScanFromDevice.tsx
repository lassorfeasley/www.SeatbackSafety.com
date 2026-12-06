import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';

import { checkOrientation, identifyCapturedFile } from '@/lib/scanOrientationQueue';

interface Props {
  panelCount?: number;
  booklet?: boolean;
  onScans: (files: FileList) => void | Promise<void>;
  disabled?: boolean;
}

export function ScanFromDevice({ onScans, disabled, panelCount = 1, booklet = false }: Props) {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => () => active.current?.abort(), []);

  if (!import.meta.env.DEV || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ||
      !navigator.userAgent.includes('Mac')) return null;

  async function capture() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setStatus('Review and approve each side in the Mac scanner window, then choose Add scans to card.');
    const batchId = crypto.randomUUID();
    const headers = { 'X-Seatback-Scan': '1', 'X-Scan-Batch': batchId, 'X-Panel-Count': String(panelCount), 'X-Booklet': booklet ? '1' : '0' };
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
    timer = window.setTimeout(collectPreview, 1000);
    try {
      const response = await fetch('/__seatback/scanner', {
        method: 'POST', headers, signal: controller.signal,
      });
      finished = true;
      window.clearTimeout(timer);
      if (response.status === 204) { setStatus('Scan cancelled.'); return; }
      if (!response.ok) throw new Error(await response.text() || 'Could not open the scanner.');
      const batch = await response.formData();
      const transfer = new DataTransfer();
      for (const page of batch.getAll('scan')) {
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
    <span role="status" className="text-xs text-muted-foreground">{status}</span>
  </div>;
}
