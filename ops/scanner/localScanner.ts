import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server, IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';

import { scanFaceLabel } from '../../src/lib/scanFaces.ts';

const run = promisify(execFile);
const localAddresses = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

// Stream completed pages in capture order. Only the native window can mark a batch complete.
export async function sendScanFiles(directory: string, response: ServerResponse) {
  const entries = await readdir(directory);
  if (!entries.includes('complete')) {
    response.writeHead(204).end();
    return;
  }
  const pages = entries.filter(name => /^scan-\d+\.(png|jpg)$/.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!pages.length) throw new Error('The scanner returned no images.');
  const labels = entries.includes('faces.json') ? JSON.parse(await readFile(path.join(directory, 'faces.json'), 'utf8')) : {};
  const boundary = randomUUID();
  async function* parts() {
    for (const name of pages) {
      const label = Array.isArray(labels[name]) ? scanFaceLabel(labels[name]) : '';
      const filename = label ? name.replace('.', ' [' + label + '].') : name;
      const mime = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
      yield `--${boundary}\r\nContent-Disposition: form-data; name="scan"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`;
      yield* createReadStream(path.join(directory, name));
      yield '\r\n';
    }
    yield `--${boundary}--\r\n`;
  }
  response.setHeader('Content-Type', `multipart/form-data; boundary=${boundary}`);
  await pipeline(Readable.from(parts()), response);
}

export function scannerHandler(
  start: (directory: string, count: string, booklet: string, signal: AbortSignal) => Promise<void>,
  server: Server | null,
  logError: (message: string) => void,
) {
  let busy = false;
  let batch: { id: string; directory: string } | undefined;
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host ?? '';
    if (!localAddresses.includes(req.socket.remoteAddress ?? '') ||
        !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) ||
        req.headers.origin !== 'http://' + host || req.headers['x-seatback-scan'] !== '1') {
      res.writeHead(403).end();
      return;
    }
    const page = /^\/orientation\/(\d{1,6})$/.exec(req.url ?? '');
    if (req.method === 'POST' && page) {
      if (!batch || req.headers['x-scan-batch'] !== batch.id) { res.writeHead(204).end(); return; }
      const preview = await readFile(path.join(batch.directory, 'scan-' + page[1].padStart(4,'0') + '.preview')).catch(() => null);
      if (preview) res.writeHead(200, {'Content-Type':'image/jpeg'}).end(preview);
      else res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST' || req.url !== '/') { res.writeHead(405).end(); return; }
    if (process.platform !== 'darwin') { res.writeHead(400).end('Device scanning needs macOS.'); return; }
    if (busy) { res.writeHead(409).end('A scanner window is already open.'); return; }
    busy = true;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    server?.once('close', cancel);
    let directory: string | undefined;
    try {
      directory = await mkdtemp(path.join(tmpdir(), 'seatback-scan-'));
      const count = Number(req.headers['x-panel-count'] ?? 1);
      const associated = String(req.headers['x-associated-faces'] ?? '').split(',').map(Number)
        .filter(n => Number.isInteger(n) && n !== 0 && Math.abs(n) <= Math.min(count, 128));
      await writeFile(path.join(directory, 'associated-faces.json'), JSON.stringify([...new Set(associated)]));
      const id = req.headers['x-scan-batch'];
      if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) batch = { id, directory };
      await start(directory, String(Number.isInteger(count) && count >= 1 && count <= 128 ? count : 1),
        req.headers['x-booklet'] === '1' ? '1' : '0', controller.signal);
      await sendScanFiles(directory, res);
    } catch (err) {
      if (!res.destroyed && !res.headersSent) {
        logError(String(err));
        res.writeHead(500).end('Could not open or read the macOS scanner window. Check the local server for details.');
      }
    } finally {
      batch = undefined;
      res.off('close', cancel);
      server?.off('close', cancel);
      try { if (directory) await rm(directory, { recursive: true, force: true }); }
      finally { busy = false; }
    }
  };
}

export function localScanner(): Plugin {
  return {
    name: 'seatback-local-scanner',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__seatback/scanner', scannerHandler(async (directory, count, booklet, signal) => {
        const helper = path.join(directory, 'ScanCard');
        const sources = ['ScanCard.m', 'ScanAreaView.m'].map(name => path.join(server.config.root, 'ops/scanner', name));
        await run('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-framework', 'Cocoa', '-framework', 'Quartz',
          '-framework', 'ImageCaptureCore', '-framework', 'ImageIO', '-framework', 'Vision', ...sources, '-o', helper], { signal });
        await copyFile(path.join(server.config.root, 'public/logo.png'), path.join(directory, 'logo.png'));
        await run(helper, [directory, count, booklet], { signal });
      }, server.httpServer, message => server.config.logger.error(message)));
    },
  };
}
