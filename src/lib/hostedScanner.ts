const companionOrigin = 'http://127.0.0.1:49327';

export const hostedScannerAvailable = ['https://www.seatbacksafety.com', 'https://seatbacksafety.com'].includes(location.origin);

export function hostedScan(batch: string, count: number, booklet: boolean, associatedFaces: number[], signal: AbortSignal,
  onPreview: (index: number, image: Blob) => void): Promise<File[]> {
  const fragment = new URLSearchParams({ batch, origin: location.origin });
  const popup = window.open(companionOrigin + '/scan#' + fragment, '_blank', 'popup,width=520,height=220');
  if (!popup) return Promise.reject(new Error('Allow pop-up windows for Seatback Safety and try again.'));
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const cleanup = () => {
      window.clearTimeout(timeout);
      window.clearInterval(closed);
      window.removeEventListener('message', ready);
      signal.removeEventListener('abort', abort);
      window.removeEventListener('pagehide', abort);
      channel.port1.postMessage({ type: 'close' });
      channel.port1.close();
      popup.close();
    };
    const abort = () => { cleanup(); reject(new DOMException('Scan cancelled.', 'AbortError')); };
    const timeout = window.setTimeout(() => {
      cleanup(); reject(new Error('Could not connect to the Mac scanner helper. Install it on this Mac, then try again.'));
    }, 12000);
    const closed = window.setInterval(() => { if (popup.closed) { cleanup(); resolve([]); } }, 500);
    function ready(event: MessageEvent) {
      if (event.origin !== companionOrigin || event.source !== popup || event.data?.type !== 'seatback-scanner-ready' || event.data.batch !== batch) return;
      window.removeEventListener('message', ready);
      window.clearTimeout(timeout);
      popup!.postMessage({ type: 'start', batch, count, booklet, associatedFaces }, companionOrigin, [channel.port2]);
    }
    channel.port1.onmessage = event => {
      const data = event.data;
      if (data?.type === 'preview') {
        if (Number.isInteger(data.index) && data.index >= 0 && data.blob instanceof Blob) onPreview(data.index, data.blob);
        return;
      }
      cleanup();
      if (data?.type === 'complete' && Array.isArray(data.files) && data.files.length &&
          data.files.every((f: unknown) => f instanceof File && ['image/jpeg','image/png'].includes(f.type))) resolve(data.files);
      else if (data?.type === 'cancel') resolve([]);
      else reject(new Error(data?.message || 'Could not receive the approved scans.'));
    };
    window.addEventListener('message', ready);
    signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('pagehide', abort, { once: true });
  });
}
