import type { Metadata } from 'next';
import VehicleModelListing from '@/components/vehicles/VehicleModelListing';
import { lookupMakeModel } from '@/lib/vehicleExistence';
import { buildVehicleMetadata, vehicleListingSeed } from '@/lib/vehicleMetadata';

/**
 * /vehicles/[make]/[model] — the same vehicle as /model/<slug>, reached from the
 * browse tree. /model/<slug> is the page we index (it is in sitemap.xml), so this
 * one renders the same listing and names that page as its canonical.
 *
 * It used to be a client page: the root layout's homepage canonical applied to
 * it, and its HTML held a spinner and no products.
 *
 * The parent layout already 404s a make+model the API confirms does not exist.
 * lookupMakeModel is cache()d, so this page and that gate share one call.
 */

type Params = { params: Promise<{ make: string; model: string }> };

async function resolveVehicle(params: Params['params']) {
  const { make, model } = await params;
  return lookupMakeModel(decodeURIComponent(make), decodeURIComponent(model));
}

/**
 * The vehicle's own /model/<slug> metadata — title, description, share image and
 * canonical — so two URLs for one vehicle present as one page. Vehicles carry no
 * admin `seo` subdoc, so this is the same computed default /model/<slug> serves.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const result = await resolveVehicle(params);
  if (result.status !== 'found' || !result.vehicle.slug) {
    // Could not tell (API blip). Keep it out of the index rather than guess a canonical.
    return { robots: { index: false, follow: true } };
  }
  return buildVehicleMetadata(result.vehicle.slug, 1);
}

export default async function VehicleMakeModelPage({ params }: Params) {
  const result = await resolveVehicle(params);
  if (result.status !== 'found' || !result.vehicle.slug) {
    // A transient failure must not be cached as a page (or as a 404, which
    // Google acts on) — a 5xx is retried. 'missing' never gets here: the layout 404s it.
    throw new Error('Vehicle lookup failed for /vehicles/[make]/[model]');
  }
  const { slug, make, model } = result.vehicle;
  const initialData = await vehicleListingSeed(slug, 1);
  return (
    <VehicleModelListing
      slug={slug}
      pageNumber={1}
      initialData={initialData as Parameters<typeof VehicleModelListing>[0]['initialData']}
      initialVehicle={{ make, model, slug }}
    />
  );
}
