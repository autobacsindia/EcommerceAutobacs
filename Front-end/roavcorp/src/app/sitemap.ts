import type { MetadataRoute } from 'next';
import { NAV, SITE } from '@/content/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ['/', ...NAV.map((n) => n.href), '/contact'];
  return paths.map((p) => ({ url: `${SITE.url}${p === '/' ? '' : p}`, changeFrequency: 'monthly', priority: p === '/' ? 1 : 0.7 }));
}
