/**
 * The one place a vehicle page's URL is built.
 *
 * Since 2026-12-10 the canonical address of a vehicle's accessories listing is
 * /vehicles/<make>/<model> (the stored spelling, URI-encoded), with deeper pages
 * at /vehicles/<make>/<model>/page/<n>. The old /model/<slug> URLs permanently
 * redirect here. Every link, canonical tag, redirect and sitemap entry goes
 * through this helper so the spelling can never drift between them — a link that
 * differs only in case or encoding would be a second URL for one page.
 */

export interface VehicleName {
  make?: string | null;
  model?: string | null;
}

/** The vehicles index — where a vehicle URL lands when there is no vehicle. */
export const VEHICLES_INDEX = '/vehicles';

/** True when both parts are present, so a /vehicles/<make>/<model> URL exists. */
export function hasVehiclePath<T extends VehicleName>(
  v: T | null | undefined,
): v is T & { make: string; model: string } {
  return Boolean(v?.make?.trim() && v?.model?.trim());
}

/**
 * /vehicles/<make>/<model>, or /vehicles/<make>/<model>/page/<n> for n > 1.
 * Falls back to the vehicles index when make or model is missing, so a caller
 * never builds a broken URL (and never the old /model/<slug>, which redirects).
 */
export function vehiclePath(v: VehicleName | null | undefined, page = 1): string {
  if (!hasVehiclePath(v)) return VEHICLES_INDEX;
  const base = `${VEHICLES_INDEX}/${encodeURIComponent(v.make.trim())}/${encodeURIComponent(v.model.trim())}`;
  return page > 1 ? `${base}/page/${Math.floor(page)}` : base;
}

/** /vehicles/<make>, with the stored spelling. */
export function vehicleMakePath(make: string): string {
  return `${VEHICLES_INDEX}/${encodeURIComponent(make.trim())}`;
}

/**
 * A link to a vehicle's page from whatever the caller holds. Prefers the
 * canonical /vehicles URL; a record without make/model (not expected — both are
 * required on the model) falls back to /model/<slug>, which redirects to the
 * right page, rather than to a guess.
 */
export function vehicleLinkHref(v: (VehicleName & { slug?: string | null }) | null | undefined): string {
  if (hasVehiclePath(v)) return vehiclePath(v);
  return v?.slug ? `/model/${encodeURIComponent(v.slug)}` : VEHICLES_INDEX;
}
