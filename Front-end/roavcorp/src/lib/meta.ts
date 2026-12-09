import type { Metadata } from 'next';
import { SITE } from '@/content/site';

/** One place builds every page's <head>: title, description, canonical URL and share card. */
export function pageMeta(path: string, title: string | null, description: string = SITE.description): Metadata {
  const fullTitle = title ? `${title} | ${SITE.name}` : `${SITE.name} | ${SITE.tagline}`;
  const url = `${SITE.url}${path === '/' ? '' : path}`;
  return {
    title: fullTitle,
    description,
    alternates: { canonical: url },
    openGraph: { title: fullTitle, description, url, siteName: SITE.name, type: 'website', locale: 'en_IN' },
    twitter: { card: 'summary_large_image', title: fullTitle, description },
  };
}
