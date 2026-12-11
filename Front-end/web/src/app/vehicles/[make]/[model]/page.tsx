import type { Metadata } from 'next';
import VehicleModelListing from '@/components/vehicles/VehicleModelListing';
import { lookupMakeModel } from '@/lib/vehicleExistence';
import JsonLd from '@/components/seo/JsonLd';
import { buildVehicleMetadata, vehicleJsonLd, vehicleListingSeed } from '@/lib/vehicleMetadata';

/**
 * /vehicles/[make]/[model] — a vehicle's accessories listing, page 1.
 *
 * Since 2026-12-10 this is the CANONICAL address of the page (it used to point
 * at /model/<slug>, which now permanently redirects here). Deeper pages live at
 * ./page/[page]. The canonical is built by lib/vehicleUrl.ts from the stored
 * spelling, so /vehicles/toyota/hilux and /vehicles/Toyota/Hilux name one URL.
 *
 * The parent layout already 404s a make+model the API confirms does not exist.
 * lookupMakeModel is cache()d, so this page and that gate share one call.
 */

type Params = { params: Promise<{ make: string; model: string }> };

async function resolveVehicle(params: Params['params']) {
  const { make, model } = await params;
  return lookupMakeModel(decodeURIComponent(make), decodeURIComponent(model));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const result = await resolveVehicle(params);
  if (result.status !== 'found' || !result.vehicle.slug) {
    // Could not tell (API blip). Keep it out of the index rather than guess a canonical.
    return { robots: { index: false, follow: true } };
  }
  return buildVehicleMetadata(result.vehicle.slug, 1, result.vehicle);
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
    <>
    <JsonLd data={await vehicleJsonLd({ ...result.vehicle, slug }, 1, initialData)} />
    <VehicleModelListing
      slug={slug}
      pageNumber={1}
      initialData={initialData as Parameters<typeof VehicleModelListing>[0]['initialData']}
      initialVehicle={{ make, model, slug }}
    />
    </>
  );
}
