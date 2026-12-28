import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderPage, resolvePage, sitemap } from '../server/archive.mjs';

const id = '01234567-89ab-cdef-0123-456789abcdef';
const draft = { id: 'f' + id.slice(1), card_mode: 'structured', card_sides: [] };
const card = {
  id, title: 'A & B <1970>', published_year: 1970, revision: 'Code A & B', airlines: { name: 'Example Air' },
  card_mode: 'structured', cover_side: 'front', cover_spread_index: 0,
  card_sides: [{ side: 'front', card_panels: [{ panel_index: 0, panel_images: [{ variant: 'full' }] }] }],
  card_aircraft: [], card_languages: [], language: 'English',
};
const db = { rows: async () => [card], image: () => 'https://example.org/og.jpg' };

test('all clients receive escaped card facts, a canonical link and the app entry point', async () => {
  const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const path = '/cards/' + id;
  const html = renderPage(template, path, await resolvePage(path, db));
  assert.match(html, /<div id="root"><article><h1>A &amp; B &lt;1970&gt;<\/h1>/);
  assert.match(html, /<dd>Example Air<\/dd>/);
  assert.match(html, /name="description" content="[^"]*Revision Code A &amp; B"/);
  assert.ok(html.includes('rel="canonical" href="https://www.seatbacksafety.com' + path + '"'));
  assert.match(html, /property="og:image" content="https:\/\/example.org\/og.jpg"/);
  assert.match(html, /<script type="module"/);
  assert.doesNotMatch(html, /http-equiv="refresh"/i);
});

test('collection HTML links only matching, published cards before JavaScript runs', async () => {
  const manufacturer = { name: 'de Havilland' };
  const aircraft = { name: 'Dash 8', aircraft_manufacturers: manufacturer };
  const published = { ...card, created_at: '2026-01-01', card_aircraft: [{ aircraft_models: aircraft }] };
  for (const section of ['airlines', 'manufacturers']) {
    const result = await resolvePage('/' + section + '/' + id, { rows: async (table, params) => {
      if (table !== 'safety_cards') return [manufacturer];
      if (params.id) return [];
      if (section === 'airlines') assert.equal(params.airline_id, 'eq.' + id);
      return [published, { ...published, id: draft.id, wizard_step: 2 }];
    } });
    assert.equal(result.noindex, false);
    assert.ok(result.fallback.includes('href="/cards/' + id + '"'));
    assert.ok(result.fallback.includes('alt="A &amp; B &lt;1970&gt;"'));
    assert.ok(!result.fallback.includes(draft.id));
  }
});

test('missing records, unpublished records, lookup failures and private routes stay distinct', async () => {
  const empty = await resolvePage('/manufacturers/' + id, { rows: async table => table === 'safety_cards' ? [] : [{ name: 'BAe' }] });
  assert.equal(empty.noindex, true);
  assert.ok(empty.fallback.includes('<h1>BAe</h1>'));
  assert.equal((await resolvePage('/cards/' + id, { rows: async () => [] })).status, 404);
  assert.deepEqual(await resolvePage('/cards/' + id, { rows: async () => [draft] }), { noindex: true });
  await assert.rejects(resolvePage('/cards/' + id, { rows: async () => { throw Error('timeout'); } }));
  for (const path of ['/admin/login', '/admin', '/search']) assert.equal((await resolvePage(path, db)).noindex, true);
  assert.equal((await resolvePage('/decades/1970', db)).status, undefined);
  assert.equal((await resolvePage('/decades/197oops', db)).status, 404);
});

test('sitemap paginates through public records and skips unpublished cards', async () => {
  const xml = await sitemap({ rows: async (table, params) => {
    if (table !== 'safety_cards') return params.id ? [] : [{ id, name: 'Fokker' }, ...(table === 'aircraft_manufacturers' ? [{ id: 'empty', name: 'BAe' }] : [])];
    if (!params.id) return [{ ...card, card_aircraft: [{ aircraft_models: { name: 'F-100', aircraft_manufacturers: { name: 'Fokker' } } }] }];
    if (params.id === 'gt.' + id) return [draft];
    return [];
  } });
  for (const section of ['cards', 'airlines', 'manufacturers']) assert.ok(xml.includes('/' + section + '/' + id));
  assert.ok(!xml.includes(draft.id));
  assert.ok(!xml.includes('/manufacturers/empty'));
  assert.ok(xml.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'));
  const coverPath = '/card-covers/' + id + '.jpg';
  assert.ok(xml.includes('/cards/' + id + '</loc><image:image><image:loc>https://www.seatbacksafety.com' + coverPath + '</image:loc></image:image></url>'));
  assert.equal(xml.match(/<image:image>/g)?.length, 1);
  const { routes } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const route = routes.find(route => route.src && new RegExp(route.src).test(coverPath));
  assert.ok(coverPath.replace(new RegExp(route.src), route.dest).endsWith('/derivatives/' + id + '/og.jpg'));
  assert.doesNotMatch(xml, /\/admin|\/search|\?q=/);
});

test('a database outage serves the app with retryable HTTP 503 and no cached error', async () => {
  const { default: handler } = await import('../api/archive.mjs');
  const headers = new Map();
  const response = {
    setHeader: (name, value) => headers.set(name, value),
    status(code) { this.code = code; return this; },
    send(body) { this.body = body; },
  };
  const previous = process.env.VITE_SUPABASE_URL;
  process.env.VITE_SUPABASE_URL = 'invalid-url';
  try {
    await handler({ query: { route: 'cards/' + id } }, response);
    assert.equal(response.code, 503);
    assert.equal(headers.get('Cache-Control'), 'no-store');
    assert.equal(headers.get('Retry-After'), '60');
    assert.ok(response.body.includes('<div id="root">'));
  } finally {
    if (previous === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previous;
  }
});
