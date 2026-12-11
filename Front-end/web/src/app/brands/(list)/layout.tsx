import type { Metadata } from 'next';
import JsonLd from '@/components/seo/JsonLd';
import { buildPageMetadata } from '@/lib/pageSeo';
import { collectionHubJsonLd, pageText } from '@/lib/jsonLd';
import { getServerApiBase, internalApiHeaders } from '@/lib/server-api';

// /brands is a client component, so its SEO metadata is provided here in a server
// layout. Scoped to the (list) group so it never reaches /brands/[slug], which
// builds its own. Managed via /admin/seo (override -> this fallback -> site default).
export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/brands', {
    title: 'Brands',
    description: 'Shop premium automotive accessory brands at Autobacs India — off-road, lighting, body kits, suspension and performance parts.',
  });

const BRANDS_TIMEOUT_MS = 4000;

/**
 * The brand list for the structured data — the same endpoint and the same
 * filter the client page applies (sanitizeBrand: a name and a clean slug), A–Z.
 *
 * The page itself loads this list in the browser, so the server needs its own
 * read; it is cached for 10 minutes like the category list, so it costs at most
 * one API call per 10 minutes. Never throws: on any failure the ItemList is
 * simply left out rather than published empty or stale.
 */
async function getBrandEntries(): Promise<Array<{ name: string; path: string }> | null> {
  try {
    const res = await fetch(`${getServerApiBase()}/products/brands`, {
      headers: internalApiHeaders(),
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(BRANDS_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { brands?: Array<{ name?: unknown; slug?: unknown }> };
    if (!Array.isArray(body?.brands)) return null;
    return body.brands
      .filter((b): b is { name: string; slug: string } =>
        typeof b?.name === 'string' && !!b.name.trim() && typeof b.slug === 'string' && /^[a-z0-9-]+$/.test(b.slug))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((b) => ({ name: b.name.trim(), path: `/brands/${b.slug}` }));
  } catch (error) {
    console.error('[brands] structured-data brand list fetch failed:', error);
    return null;
  }
}

export default async function BrandsListLayout({ children }: { children: React.ReactNode }) {
  const [metadata, entries] = await Promise.all([generateMetadata(), getBrandEntries()]);
  const jsonLd = collectionHubJsonLd({
    path: '/brands',
    crumb: 'Brands',
    text: pageText(metadata),
    entries,
    listName: 'Shop by brand',
  });
  return (
    <>
      <JsonLd data={jsonLd} />
      {children}
    </>
  );
}
