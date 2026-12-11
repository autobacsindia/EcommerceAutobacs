import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import VehicleModelListing from '@/components/vehicles/VehicleModelListing';
import { lookupMakeModel } from '@/lib/vehicleExistence';
import JsonLd from '@/components/seo/JsonLd';
import { buildVehicleMetadata, vehicleJsonLd, vehicleListingSeed, vehiclePageCount } from '@/lib/vehicleMetadata';
import { vehiclePath } from '@/lib/vehicleUrl';

/**
 * /vehicles/[make]/[model]/page/[page] — deeper pages of a vehicle's listing
 * (moved here from /model/<slug>/page/<n> on 2026-12-10, which redirects here).
 *
 *  - Each page self-canonicalises (buildVehicleMetadata), so deep pages stay
 *    indexable without duplicating page 1.
 *  - Page 1 (or junk like /page/0) has its home at /vehicles/<make>/<model>.
 *  - A page past the vehicle's last one is a 404, not an empty listing answering
 *    200 — but only when the count is KNOWN; an outage never 404s a real page.
 *
 * The [model] layout has already 404ed an unknown make+model.
 *
 * ⚠️ Do NOT add a loading.tsx here or above: a Suspense boundary commits HTTP 200
 * before notFound() / the redirect can throw.
 */

type Params = { params: Promise<{ make: string; model: string; page: string }> };

function parsePage(raw: string): number {
  return Math.max(1, parseInt(raw, 10) || 1);
}

async function resolve(params: Params['params']) {
  const { make, model, page } = await params;
  const result = await lookupMakeModel(decodeURIComponent(make), decodeURIComponent(model));
  if (result.status !== 'found' || !result.vehicle.slug) {
    // 'missing' never gets here (the layout 404s it); a failed lookup is a 5xx.
    throw new Error('Vehicle lookup failed for /vehicles/[make]/[model]/page/[page]');
  }
  return { vehicle: result.vehicle as typeof result.vehicle & { slug: string }, pageNumber: parsePage(page) };
}

async function leaveIfPastEnd(slug: string, pageNumber: number) {
  const pages = await vehiclePageCount(slug);
  if (pages !== null && pageNumber > pages) notFound();
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { vehicle, pageNumber } = await resolve(params);
  if (pageNumber <= 1) permanentRedirect(vehiclePath(vehicle));
  await leaveIfPastEnd(vehicle.slug, pageNumber);
  return buildVehicleMetadata(vehicle.slug, pageNumber, vehicle);
}

export default async function Page({ params }: Params) {
  const { vehicle, pageNumber } = await resolve(params);
  if (pageNumber <= 1) permanentRedirect(vehiclePath(vehicle));
  // Range check and products in flight at once; the seed never throws.
  const seed = vehicleListingSeed(vehicle.slug, pageNumber);
  const [, initialData] = await Promise.all([leaveIfPastEnd(vehicle.slug, pageNumber), seed]);
  return (
    <>
    <JsonLd data={await vehicleJsonLd(vehicle, pageNumber, initialData)} />
    <VehicleModelListing
      slug={vehicle.slug}
      pageNumber={pageNumber}
      initialData={initialData as Parameters<typeof VehicleModelListing>[0]['initialData']}
      initialVehicle={{ make: vehicle.make, model: vehicle.model, slug: vehicle.slug }}
    />
    </>
  );
}
