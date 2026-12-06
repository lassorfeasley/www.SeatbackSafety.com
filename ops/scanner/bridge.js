const allowed = ['https://www.seatbacksafety.com', 'https://seatbacksafety.com'];
const params = new URLSearchParams(location.hash.slice(1));
const origin = params.get('origin');
const batch = params.get('batch');
const status = document.querySelector('[role=status]');
const openerWindow = window.opener;

if (openerWindow && allowed.includes(origin) && /^[a-f0-9-]{36}$/.test(batch || '')) {
  const start = async event => {
    if (event.origin !== origin || event.source !== openerWindow || event.data?.type !== 'start' ||
        event.data.batch !== batch || !event.ports[0]) return;
    window.removeEventListener('message', start);
    const port = event.ports[0];
    const controller = new AbortController();
    const cancel = () => controller.abort();
    window.addEventListener('pagehide', cancel, { once: true });
    port.onmessage = e => {
      if (e.data?.type === 'close') { cancel(); window.close(); }
    };
    const headers = { 'X-Seatback-Scan': '1', 'X-Scan-Batch': batch,
      'X-Associated-Faces': (event.data.associatedFaces ?? []).join(','),
      'X-Panel-Count': String(event.data.count), 'X-Booklet': event.data.booklet ? '1' : '0' };
    const options = { method: 'POST', headers, signal: controller.signal };
    let finished = false;
    let index = 0;
    let timer;
    async function preview() {
      try {
        const response = await fetch('/__seatback/scanner/orientation/' + (index+1), options);
        if (response.status === 200 && !finished) {
          const blob = await response.blob();
          if (!finished) port.postMessage({ type: 'preview', index: index++, blob });
        }
      } catch { /* The full scan is also checked on return. */ }
      if (!finished && !controller.signal.aborted) timer = setTimeout(preview, 1000);
    }
    status.textContent = 'Approve the pages in the Mac scanner window, then choose Add scans to card.';
    timer = setTimeout(preview, 1000);
    try {
      const response = await fetch('/__seatback/scanner', options);
      if (response.status === 204) { port.postMessage({ type: 'cancel' }); return; }
      if (!response.ok) throw new Error(response.status === 409 ? 'A scanner window is already open.' : 'Could not open the Mac scanner.');
      const files = (await response.formData()).getAll('scan');
      if (!files.length) throw new Error('The scanner returned no images.');
      status.textContent = 'Returning approved pages to your card…';
      port.postMessage({ type: 'complete', files });
    } catch (e) {
      if (!controller.signal.aborted) port.postMessage({ type: 'error', message: e.message });
    } finally { finished = true; clearTimeout(timer); }
  };
  window.addEventListener('message', start);
  openerWindow.postMessage({ type: 'seatback-scanner-ready', batch }, origin);
} else {
  status.textContent = 'Open a card in the Seatback Safety admin and click Scan from device.';
}
