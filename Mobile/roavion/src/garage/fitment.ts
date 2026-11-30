/**
 * "Fits your car": does a product list the customer's saved car?
 *
 * Products carry `compatibleVehicles` as Vehicle ids. The saved car is a make
 * and (usually) a model, so it is first turned into the ids of the matching
 * catalogue vehicles, then compared id to id — the same comparison the server
 * makes for "Only parts for my car", so a card's badge and the filtered grid
 * can never disagree about what fits.
 *
 * ── Why there is no "Universal fit" ─────────────────────────────────────────
 * A product with no cars listed is NOT universal in our data. On 2026-11-29,
 * 298 of 953 live products listed no car, and many were plainly for one car
 * ("KYB Suspension for Suzuki Jimny", "…for Toyota Hilux Revo"). Calling those
 * universal would tell a Swift owner a Hilux kit fits. Until products carry a
 * real "fits all cars" flag, an empty list means "we don't know" and shows no
 * badge at all.
 *
 * Display only. Never touches the cart or a price.
 *
 * Pure: runs under `node --test`.
 */
import type { Vehicle } from './vehicles';

/** One vehicle from the catalogue's /vehicles list. */
export interface CatalogVehicle {
  id: string;
  make: string;
  model: string;
}

/**
 * - `fits`: the product lists the saved car.
 * - `not-listed`: the product lists cars, and the saved car is not one of them.
 * - `unknown`: the product lists no cars, so we cannot say either way.
 */
export type FitStatus = 'fits' | 'not-listed' | 'unknown';

const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

/**
 * The catalogue vehicle ids that are the saved car.
 *
 * Make + model → that one model. Make only → every model of that make.
 * Returns null when there is no car, or when the catalogue has no such car
 * (renamed or removed): with nothing to compare against, the honest answer is
 * no badge, not "Not listed" on every product in the shop.
 */
export function carVehicleIds(car: Vehicle | null, catalog: readonly CatalogVehicle[] | undefined): Set<string> | null {
  if (!car || !norm(car.make) || !catalog?.length) return null;
  const make = norm(car.make);
  const model = norm(car.model);
  const ids = catalog
    .filter((v) => norm(v.make) === make && (!model || norm(v.model) === model))
    .map((v) => v.id)
    .filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

/** How a product relates to the saved car. Null when there is no car to compare. */
export function fitStatus(productVehicleIds: readonly string[], carIds: ReadonlySet<string> | null): FitStatus | null {
  if (!carIds) return null;
  if (!productVehicleIds.length) return 'unknown';
  return productVehicleIds.some((id) => carIds.has(id)) ? 'fits' : 'not-listed';
}

/** "Toyota Hilux", or just "Toyota" for a car saved without a model. */
export function carName(car: Vehicle): string {
  return car.model ? `${car.make} ${car.model}` : car.make;
}

/**
 * The words on the badge, or null for no badge.
 *
 * A make-only car ("Toyota") cannot be told "Fits your Toyota": the part may
 * be listed for a Hilux while they drive a Fortuner. So it says which make the
 * part is listed for, and the product page shows the exact models.
 */
export function fitLabel(status: FitStatus | null, car: Vehicle | null): string | null {
  if (!status || !car || status === 'unknown') return null;
  if (status === 'fits') return car.model ? `Fits your ${carName(car)}` : `Fits ${car.make} models`;
  // Not "…for your Toyota Hilux": even "…for your Hilux" is cut off on a
  // 2-column card at 375pt. The green "Fits" badge names the car; this one
  // does not need to.
  return 'Not listed for your car';
}
