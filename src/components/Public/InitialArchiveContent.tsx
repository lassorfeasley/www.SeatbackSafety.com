import { useLayoutEffect, useRef } from 'react';

// Capture the server-rendered article before createRoot mounts the interactive view.
const initialArticle = document.querySelector<HTMLElement>('#root > article');
const initialPath = window.location.pathname.replace(/\/+$/, '');

export const initialArticleHasCards = Boolean(initialArticle?.querySelector('a[href^="/cards/"]'));

export function hasInitialArchiveContent(path: string) {
  return Boolean(initialArticle && initialPath === path);
}

export function InitialArchiveContent() {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (initialArticle) container.current?.replaceChildren(initialArticle);
  }, []);
  return <div ref={container} />;
}
