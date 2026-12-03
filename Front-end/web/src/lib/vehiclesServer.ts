import { cache } from 'react';
import { getServerApiBase, internalApiHeaders } from '@/lib/server-api';
import { getVehicleImageUrl } from '@/services/vehicleService';

/**
 * Server-side vehicle list for the /vehicles browse pages.
 *
 * Those pages were client components that fetched on mount, so their server
 * HTML carried no vehicle links at all — a crawler saw a skeleton. The server
 * pages now fetch this and hand it to the (still client) browser as its first
 * state.
 *
 * - Trimmed to what a tile renders: the whole list is inlined into the HTML as
 *   props, so full documents would be dead weight.
 * - `isActive` is filtered by the endpoint (`find({ isActive: true })`); the
 *   filter here is a second guard.
 * - Time-based revalidate only, deliberately untagged — there is no `vehicles:`
 *   prefix in the revalidate allowlist (see lib/vehicleExistence.ts makeExists).
 * - Never throws: null means "could not tell", and the client then loads the list
 *   itself, as it always did. An outage must not cache an empty browse page.
 */
export interface VehicleTile {
  _id: string;
  make: string;
  model: string;
  slug: string;
  image?: { url: string; alt: string };
}

const TIMEOUT_MS = 4000;

export const getActiveVehicles = cache(async function getActiveVehicles(): Promise<VehicleTile[] | null> {
  try {
    const res = await fetch(`${getServerApiBase()}/vehicles`, {
      headers: internalApiHeaders(),
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (!Array.isArray(body?.vehicles)) return null;
    return (body.vehicles as Array<Record<string, unknown>>)
      .filter((v) => v && v.isActive !== false && typeof v.slug === 'string' && v.slug && v.make && v.model)
      .map((v) => {
        const make = String(v.make);
        const model = String(v.model);
        const slug = String(v.slug);
        const image = v.image as { url?: string; alt?: string } | undefined;
        // Same fallback as vehicleService.getAllVehicles, so server and client tiles match.
        const url = image?.url || getVehicleImageUrl(slug);
        return {
          _id: String(v._id ?? slug),
          make,
          model,
          slug,
          ...(url ? { image: { url, alt: image?.alt || `${make} ${model}` } } : {}),
        };
      });
  } catch (error) {
    console.error('[vehicles] server vehicle list fetch failed:', error);
    return null;
  }
});

/** One make's models, A–Z, matched case-insensitively. null = could not tell. */
export async function getVehiclesForMake(make: string): Promise<VehicleTile[] | null> {
  const all = await getActiveVehicles();
  if (!all) return null;
  const wanted = make.trim().toLowerCase();
  return all
    .filter((v) => v.make.toLowerCase() === wanted)
    .sort((a, b) => a.model.localeCompare(b.model));
}
