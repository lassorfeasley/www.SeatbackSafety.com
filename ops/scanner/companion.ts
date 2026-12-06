import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { scannerHandler } from './localScanner';

const run = promisify(execFile);
const asset = (name: string) => new URL(name, import.meta.url);
const port = 49327;
const server = createServer();
const capture = scannerHandler(async (directory, count, booklet, signal) => {
  await run(fileURLToPath(asset('./ScanCard')), [directory, count, booklet], { signal });
}, server, console.error);

server.on('request', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (req.headers.host !== '127.0.0.1:' + port) { res.writeHead(403).end(); return; }
  if (req.method === 'GET' && (req.url === '/scan' || req.url === '/bridge.js')) {
    const script = req.url === '/bridge.js';
    try {
      const data = await readFile(asset(script ? './bridge.js' : './bridge.html'));
      res.writeHead(200, { 'Content-Type': script ? 'text/javascript' : 'text/html; charset=utf-8' }).end(data);
    } catch { res.writeHead(500).end('Reinstall the Seatback scanner helper.'); }
    return;
  }
  const prefix = '/__seatback/scanner';
  if (req.url === prefix || req.url?.startsWith(prefix + '/')) {
    req.url = req.url.slice(prefix.length) || '/';
    await capture(req, res);
  } else res.writeHead(404).end();
});
server.listen(port, '127.0.0.1');
