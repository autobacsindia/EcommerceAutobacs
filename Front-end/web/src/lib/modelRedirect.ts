import { lookupVehicle } from '@/lib/vehicleMetadata';
import { resolveLegacyTarget } from '@/lib/legacyTargetServer';
import { VEHICLES_INDEX, hasVehiclePath, vehiclePath } from '@/lib/vehicleUrl';

/**
 * /model/<slug> — retired 2026-12-10. The canonical address of a vehicle's
 * accessories listing is now /vehicles/<make>/<model> (lib/vehicleUrl.ts), so
 * every /model URL answers with ONE permanent redirect and never renders:
 *
 *  - a real vehicle               → /vehicles/<make>/<model>
 *  - a WooCommerce-era tag archive (/model/hilux-led-lights) → the vehicle or
 *    product it names (lib/legacyTarget.ts already returns /vehicles paths, so
 *    this is one hop, not two)
 *  - anything else                → /vehicles (owner's call: a visitor typing a
 *    car name lands on the car list rather than a 404)
 *
 * A FAILED lookup is not "missing": it must never become a permanent redirect
 * away from a real vehicle page, so it throws (error.tsx, a retryable 5xx).
 */
export async function modelRedirectTarget(slug: string, page = 1): Promise<string> {
  const result = await lookupVehicle(slug);
  if (result.status === 'found') {
    return hasVehiclePath(result.vehicle) ? vehiclePath(result.vehicle, page) : VEHICLES_INDEX;
  }
  if (result.status === 'error') throw new Error(`Vehicle lookup failed for /model/${slug}`);
  const target = await resolveLegacyTarget(slug, 'model');
  return target && !target.startsWith('/model/') ? target : VEHICLES_INDEX;
}
