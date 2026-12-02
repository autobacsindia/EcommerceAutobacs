import type { Metadata } from 'next';
import MakeModels from '@/components/vehicles/MakeModels';
import { buildPageMetadata } from '@/lib/pageSeo';
import { getVehiclesForMake } from '@/lib/vehiclesServer';

/**
 * /vehicles/[make] — server component, so the make's /model/<slug> links are in
 * the server HTML. The parent layout has already 404ed an unknown make.
 */

type Params = { params: Promise<{ make: string }> };

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The stored spelling ("Land Rover") when we have it — one canonical per make. */
async function resolveMake(rawMake: string) {
  const urlMake = decodeURIComponent(rawMake);
  const vehicles = await getVehiclesForMake(urlMake);
  return { vehicles, makeName: vehicles?.[0]?.make || titleCase(urlMake) };
}

/**
 * Config-driven SEO (admin PageSeo override → this fallback → site default). The
 * canonical is the stored spelling, so /vehicles/toyota and /vehicles/Toyota name
 * one URL — and no longer the homepage, which the root layout's canonical gave
 * every client page under here.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { makeName } = await resolveMake((await params).make);
  return buildPageMetadata(`/vehicles/${encodeURIComponent(makeName)}`, {
    title: `${makeName} Accessories & Parts by Model`,
    description: `Choose your ${makeName} model to see the accessories and parts that fit it — shop by vehicle at Autobacs India.`,
  });
}

export default async function VehicleMakePage({ params }: Params) {
  const { make } = await params;
  const { vehicles } = await resolveMake(make);
  return <MakeModels make={decodeURIComponent(make)} initialVehicles={vehicles} />;
}
