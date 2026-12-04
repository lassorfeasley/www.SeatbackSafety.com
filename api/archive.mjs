import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { publicDatabase, renderPage, resolvePage, sitemap } from '../server/archive.mjs';

let template;
export default async function handler(req, res) {
  const path = '/' + String(req.query.route ?? '').replace(/^\/+|\/+$/g, '');
  const isSitemap = path === '/sitemap.xml';
  const db = publicDatabase(process.env);
  let page;
  let body;
  try {
    if (isSitemap) body = await sitemap(db);
    else page = await resolvePage(path, db);
  } catch (error) {
    console.error('Archive lookup failed', error.message);
    page = { status: 503 };
    res.setHeader('Retry-After', '60');
  }
  const status = page?.status || 200;
  if (page?.noindex || status === 404) res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  if (status === 200 && !page?.noindex) {
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=60');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  if (!isSitemap) {
    template ??= await readFile(join(process.cwd(), 'dist/index.html'), 'utf8');
    body = renderPage(template, path, page);
  }
  res.setHeader('Content-Type', (isSitemap && status === 200 ? 'application/xml' : isSitemap ? 'text/plain' : 'text/html') + '; charset=utf-8');
  res.status(status).send(body ?? 'Temporarily unavailable');
}
