import type { Metadata } from 'next';
import { SITE } from '@/content/site';

/** Share card for every page (1200×630, public/og.png; ?v=2 makes share caches fetch the new-logo card). */
const OG_IMAGE = { url: '/og.png?v=2', width: 1200, height: 630, alt: `${SITE.name}: ${SITE.tagline}` };

/** One place builds every page's <head>: title, description, canonical URL and share card. */
export function pageMeta(path: string, title: string | null, description: string = SITE.description): Metadata {
  const fullTitle = title ? `${title} | ${SITE.name}` : `${SITE.name} | ${SITE.tagline}`;
  const url = `${SITE.url}${path === '/' ? '' : path}`;
  return {
    title: fullTitle,
    description,
    alternates: { canonical: url },
    openGraph: { title: fullTitle, description, url, siteName: SITE.name, type: 'website', locale: 'en_IN', images: [OG_IMAGE] },
    twitter: { card: 'summary_large_image', title: fullTitle, description, images: [OG_IMAGE.url] },
  };
}
