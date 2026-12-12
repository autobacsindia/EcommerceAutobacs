/**
 * Installer Finder: the same public endpoints the website uses.
 * GET /installers (cursor-paginated, A→Z) and GET /installers/:slug.
 */
import { api } from './client';
import { toInstaller, type Installer } from '../installers/rules';

/** Rows per request; the server caps it at 500. */
const PAGE = 500;
/** Safety stop: 10 × 500 installers is far beyond today's network. */
const MAX_PAGES = 10;

/** Every active installer, following the cursor. Rows that cannot go on a map are dropped. */
export async function fetchInstallers(signal?: AbortSignal): Promise<Installer[]> {
  const out: Installer[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const qs = `limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res: { items?: unknown[]; nextCursor?: string | null } = await api.get(`/installers?${qs}`, signal);
    for (const row of res.items ?? []) {
      const it = toInstaller(row);
      if (it) out.push(it);
    }
    cursor = res.nextCursor ?? null;
    if (!cursor) break;
  }
  return out;
}

/** One installer with full details. A 404 surfaces as ApiError(status 404). */
export async function fetchInstaller(slug: string, signal?: AbortSignal): Promise<Installer | null> {
  const res = await api.get<{ installer?: unknown }>(`/installers/${encodeURIComponent(slug)}`, signal);
  return toInstaller(res.installer);
}
