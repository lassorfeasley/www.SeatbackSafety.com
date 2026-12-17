export const origin = 'https://www.seatbacksafety.com';
export const decades = ['1960', '1970', '1980', '1990', '2000', '2010', '2020'];
export const homeTitle = 'Seatback Safety by Lassor';
const homeDescription = "Explore Lassor's airline safety card collection archive";
export const browsePages = new Map([
  ['/', homeDescription],
  ['/airlines', 'Airlines'],
  ['/manufacturers', 'Manufacturers'],
  ['/countries', 'Countries'],
  ['/decades', 'Decades'],
  ['/about', 'This collection catalogs safety cards from airlines around the world, spanning decades of aviation history.'],
]);

/** @param {string} path @param {{label?: string, description?: string, image?: string}} detail */
export function pageMetadata(path, detail = {}) {
  const [, section, id] = path.split('/');
  const isCard = section === 'cards' && Boolean(id);
  const fallback = section === 'decades' && decades.includes(id) ? id + "'s"
    : browsePages.get(path) ?? detail.label ?? homeDescription;
  const description = detail.description || (fallback === homeDescription ? fallback : [detail.label || fallback, 'Seatback Safety'].join(' — '));
  const socialTitle = detail.label || (path === '/' ? 'Seatback Safety — Airline Safety Card Collection'
    : browsePages.has(path) && path !== '/about' ? fallback : path === '/about' ? 'About This Collection' : fallback);
  return {
    tabTitle: isCard ? (detail.label ? detail.label + ' — Seatback Safety' : 'Seatback Safety Card') : homeTitle,
    canonical: origin + path,
    description,
    socialTitle,
    type: isCard ? 'article' : 'website',
    image: detail.image || origin + '/og-home.svg',
  };
}

/** @param {{title?: string|null, airline?: string|null, year?: number|null, revision?: string|null, aircraft?: string|null, image?: string|null}} card */
export function cardMetadata(card) {
  const revision = card.revision?.trim();
  return {
    label: card.title || undefined,
    description: [card.title, card.airline, card.aircraft, card.year, revision && 'Revision ' + revision].filter(Boolean).join(' · ') || undefined,
    image: card.image || undefined,
  };
}
