import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { pageMetadata } from './archivePages.mjs';

export function updateMetadata(path: string, detail?: Parameters<typeof pageMetadata>[1]) {
  const meta = pageMetadata(path.replace(/\/+$/, '') || '/', detail);
  document.title = meta.tabTitle;
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', meta.canonical);
  for (const [key, value] of Object.entries({
    description: meta.description, 'og:description': meta.description, 'twitter:description': meta.description,
    'og:title': meta.socialTitle, 'twitter:title': meta.socialTitle, 'og:type': meta.type,
    'og:image': meta.image, 'twitter:image': meta.image, 'og:url': meta.canonical,
  })) {
    document.querySelector(`meta[${key.startsWith('og:') ? 'property' : 'name'}="${key}"]`)?.setAttribute('content', value);
  }
}

// Initial requests already have the server's metadata. Reset it on client navigation.
export function RouteMetadata() {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    if (pathname !== previous.current) updateMetadata(pathname);
    previous.current = pathname;
  }, [pathname]);
  return null;
}
