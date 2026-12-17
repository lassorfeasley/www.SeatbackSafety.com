import { browsePages, cardMetadata, decades, origin, pageMetadata } from '../src/lib/archivePages.mjs';

const tables = { cards: 'safety_cards', airlines: 'airlines', manufacturers: 'aircraft_manufacturers' };
const coverFields = 'id,card_mode,cover_side,cover_spread_index,card_sides(side,card_panels(panel_index,panel_images(variant)))';
const modelFields = 'name,aircraft_manufacturers(name)';
const variantFields = 'name,aircraft_models(' + modelFields + ')';
const selects = {
  cards: [coverFields, 'title,published_year,revision,language,notes,airlines(name),card_languages(language,sort_order)',
    'aircraft_variants(' + variantFields + ')',
    'card_aircraft(sort_order,aircraft_variants(' + variantFields + '),aircraft_models(' + modelFields + '))'].join(','),
  airlines: 'name,description', manufacturers: 'name,country',
};

export function publicDatabase(env) {
  const base = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
  const key = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
  return {
    image: id => base + '/storage/v1/object/public/derivatives/' + id + '/og.jpg',
    async rows(table, params) {
      if (!base || !key) throw new Error('Public database configuration missing');
      const url = new URL('/rest/v1/' + table, base);
      url.search = new URLSearchParams(params).toString();
      const res = await fetch(url, {
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Accept-Profile': 'seatback' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error('Public database returned ' + res.status);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Invalid public database response');
      return rows;
    },
  };
}

// Mirrors the cover-image fallback in fetchCards, including legacy cards.
export function inPublicGallery(card) {
  return card.card_mode === 'unstructured' || card.card_sides.some(side =>
    side.card_panels.some(panel => panel.panel_images.some(image =>
      image.variant === 'thumbnail' || (side.side === card.cover_side && panel.panel_index === card.cover_spread_index))));
}

async function listPublicPaths(db, section) {
  const paths = [];
  // Keyset pagination also works when PostgREST imposes a smaller page size.
  let cursor;
  for (;;) {
    const params = { select: section === 'cards' ? coverFields : 'id', order: 'id.asc', limit: '200' };
    if (cursor) params.id = 'gt.' + cursor;
    const rows = await db.rows(tables[section], params);
    if (!rows.length) return paths;
    for (const row of rows) {
      if (section !== 'cards' || inPublicGallery(row)) paths.push('/' + section + '/' + row.id);
    }
    cursor = rows.at(-1).id;
  }
}

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export async function sitemap(db) {
  const groups = await Promise.all(Object.keys(tables).map(section => listPublicPaths(db, section)));
  const paths = [...browsePages.keys(), ...decades.map(d => '/decades/' + d), ...groups.flat()];
  const entries = paths.map(path => {
    let image = '';
    if (path.startsWith('/cards/')) {
      const id = path.slice('/cards/'.length);
      image = '<image:image><image:loc>' + escape(origin + '/card-covers/' + id + '.jpg') + '</image:loc></image:image>';
    }
    return '  <url><loc>' + escape(origin + path) + '</loc>' + image + '</url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'
    + entries.join('\n') + '\n</urlset>';
}

function cardPage(card, image) {
  const aircraft = card.card_aircraft.length ? card.card_aircraft.sort((a, b) => a.sort_order - b.sort_order)
    : [{ aircraft_variants: card.aircraft_variants }];
  const label = aircraft.map(entry => {
    const variant = entry.aircraft_variants;
    const model = variant?.aircraft_models || entry.aircraft_models;
    return [model?.aircraft_manufacturers?.name, model?.name, variant?.name].filter(Boolean).join(' ');
  }).filter(Boolean).join(', ');
  const languages = card.card_languages.length
    ? card.card_languages.sort((a, b) => a.sort_order - b.sort_order).map(row => row.language)
    : (card.language || '').split(',').map(s => s.trim()).filter(Boolean);
  const airline = card.airlines?.name;
  const fields = [['Airline', airline], ['Aircraft', label], ['Year', card.published_year], ['Revision', card.revision],
    [languages.length === 1 ? 'Language' : 'Languages', languages.join(', ')], ['Notes', card.notes]];
  return {
    detail: cardMetadata({ title: card.title, airline, aircraft: label, year: card.published_year, revision: card.revision, image }),
    // The JavaScript viewer already presents these fields in its Card info panel.
    fallback: '<article><h1>' + escape(card.title || 'Card info') + '</h1><dl>' + fields.filter(([, v]) => v)
      .map(([k, v]) => '<dt>' + k + '</dt><dd>' + escape(v) + '</dd>').join('') + '</dl></article>',
  };
}

export async function resolvePage(path, db) {
  if (browsePages.has(path)) return {};
  if (['/archive', '/legacy'].includes(path)) return { detail: { label: 'Seatback Safety', description: "Lassor’s personal collection of airline seatback safety procedure cards." } };
  if (path === '/search' || /^\/admin(?:\/|$)/.test(path)) return { noindex: true };
  const match = /^\/(cards|decades|airlines|manufacturers)\/([^/]+)$/.exec(path);
  if (!match) return { status: 404 };
  const [, section, id] = match;
  if (section === 'decades') return decades.includes(id) ? {} : { status: 404 };
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return { status: 404 };
  const [row] = await db.rows(tables[section], { select: selects[section], id: 'eq.' + id, limit: '1' });
  if (!row) return { status: 404 };
  if (section === 'cards') return inPublicGallery(row) ? cardPage(row, db.image(id)) : { noindex: true };
  return { detail: { label: row.name, description: section === 'airlines' ? row.description : [row.name, row.country].filter(Boolean).join(' · ') } };
}

export function renderPage(template, path, page) {
  const meta = pageMetadata(path, page.detail);
  const values = {
    description: meta.description, 'og:description': meta.description, 'twitter:description': meta.description,
    'og:type': meta.type, 'og:title': meta.socialTitle, 'twitter:title': meta.socialTitle,
    'og:url': meta.canonical, 'og:image': meta.image, 'twitter:image': meta.image,
  };
  return template.replace(/<title>.*?<\/title>/, () => '<title>' + escape(meta.tabTitle) + '</title>')
    .replace(/<link rel="canonical" href="[^"]*"/, () => '<link rel="canonical" href="' + escape(meta.canonical) + '"')
    .replace(/(<meta (?:property|name)="([^"]+)" content=")[^"]*"/g,
      (tag, prefix, name) => Object.hasOwn(values, name) ? prefix + escape(values[name]) + '"' : tag)
    .replace('<div id="root"></div>', () => '<div id="root">' + (page.fallback ? '<noscript>' + page.fallback + '</noscript>' : '') + '</div>');
}
