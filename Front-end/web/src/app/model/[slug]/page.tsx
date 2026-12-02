import { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import VehicleModelListing from '@/components/vehicles/VehicleModelListing';
import { buildVehicleMetadata, lookupVehicle, vehicleListingSeed } from '@/lib/vehicleMetadata';
import { resolveLegacyTarget } from '@/lib/legacyTargetServer';

/**
 * An unknown slug used to render a full listing page titled after the slug
 * itself — buildVehicleMetadata falls back to a title-cased slug when the
 * lookup misses — so /model/anything-at-all answered HTTP 200 with a plausible
 * "Anything At All Accessories" page. A soft 404, and an unusually inviting one
 * for a crawler.
 *
 * A slug the API confirms does not exist is almost always a WooCommerce-era
 * product-tag archive (/model/hilux-led-lights): those go to the vehicle they name
 * (/model/toyota-hilux), or a matching product, else a real 404 — never to the
 * noindex product search (lib/legacyTarget.ts). A FAILED lookup still 404s —
 * it must never become a permanent redirect away from a real vehicle.
 *
 * lookupVehicle is cache()d, so this check and generateMetadata share one call.
 *
 * ⚠️ Do NOT add a loading.tsx to this segment or any ancestor: a Suspense
 * boundary above this await commits HTTP 200 before notFound() / the redirect
 * can throw.
 */
async function resolveOrLeave(slug: string) {
  const result = await lookupVehicle(slug);
  if (result.status === 'missing') {
    // A WooCommerce tag archive: to the vehicle it names (or a product), else 404 —
    // never to /products/search, which is noindex.
    const target = await resolveLegacyTarget(slug, 'model');
    if (target && target !== `/model/${slug}`) permanentRedirect(target);
    notFound();
  }
  if (result.status !== 'found') notFound();
  return result.vehicle;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  await resolveOrLeave(slug);
  return buildVehicleMetadata(slug, 1);
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Page 1's products in the server HTML — real /products/ links for crawlers.
  // Started alongside the lookup, not after it: on a cold render the two upstream
  // calls ran back to back (~0.33 s each). The seed never throws, so if the lookup
  // 404s or redirects, the in-flight fetch is simply dropped.
  const seed = vehicleListingSeed(slug, 1);
  const vehicle = await resolveOrLeave(slug);
  const initialData = await seed;
  return (
    <VehicleModelListing
      slug={slug}
      pageNumber={1}
      initialData={initialData as Parameters<typeof VehicleModelListing>[0]['initialData']}
      initialVehicle={{ make: vehicle.make, model: vehicle.model, slug }}
    />
  );
}
