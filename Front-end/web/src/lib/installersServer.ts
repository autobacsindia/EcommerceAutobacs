/**
 * Server-side reads for the Installer Finder. Tagged so a staff edit refreshes
 * the pages within seconds: the backend revalidates `installer:list` and
 * `installer:<slug>` on every write (Back-end/server/utils/nextTags.js).
 */
import { cache } from 'react';
import { getServerApiBase, internalApiHeaders, fetchEntityOrNull } from '@/lib/server-api';
import type { Installer, InstallerSummary } from '@/lib/installers';

/** Pages of 500 (the API maximum). 10 pages = 5,000 installers, far past today's list. */
const PAGE = 500;
const MAX_PAGES = 10;
const REVALIDATE = 600;

/**
 * Every active installer, A→Z, following the API's cursor. Returns null when the
 * API could not be reached, so the page can say "try again" instead of "none".
 */
export const getAllInstallers = cache(async (): Promise<InstallerSummary[] | null> => {
  const out: InstallerSummary[] = [];
  let cursor: string | null = null;
  try {
    for (let i = 0; i < MAX_PAGES; i++) {
      const qs = new URLSearchParams({ limit: String(PAGE), ...(cursor ? { cursor } : {}) });
      const res = await fetch(`${getServerApiBase()}/installers?${qs}`, {
        headers: internalApiHeaders(),
        next: { revalidate: REVALIDATE, tags: ['installer:list'] },
      });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const body = (await res.json()) as { items?: InstallerSummary[]; nextCursor?: string | null };
      out.push(...(body.items ?? []));
      cursor = body.nextCursor ?? null;
      if (!cursor) break;
    }
    return out;
  } catch (err) {
    console.error('[installers] list fetch failed:', (err as Error).message);
    return null;
  }
});

/** One active installer, or null for a real 404 (throws when unsure — see fetchEntityOrNull). */
export const getInstaller = cache(async (slug: string): Promise<Installer | null> =>
  fetchEntityOrNull<Installer>(
    `${getServerApiBase()}/installers/${encodeURIComponent(decodeURIComponent(slug))}`,
    (body) => {
      const b = body as { success?: boolean; installer?: Installer };
      return b?.success && b.installer?.slug ? b.installer : null;
    },
    {
      headers: internalApiHeaders(),
      next: { revalidate: REVALIDATE, tags: ['installer:list', `installer:${slug}`] },
    },
  ),
);
