import VehiclesBrowser from '@/components/vehicles/VehiclesBrowser';
import JsonLd from '@/components/seo/JsonLd';
import { getActiveVehicles, type VehicleTile } from '@/lib/vehiclesServer';
import { collectionHubJsonLd, pageText } from '@/lib/jsonLd';
import { vehicleMakePath } from '@/lib/vehicleUrl';
import { generateMetadata } from './layout';

/**
 * /vehicles — server component. Fetches the vehicle list so every make and
 * /model/<slug> link is in the server HTML; the browser (chips + search) stays a
 * client component on top. Metadata lives in the sibling layout (buildPageMetadata).
 * Revalidates with the list itself (1h, see lib/vehiclesServer.ts).
 */
export default async function VehiclesPage() {
  const vehicles = await getActiveVehicles();
  // CollectionPage + ItemList of every make (each make's own page), built from
  // the same list the page renders. name/description = the layout's metadata.
  const jsonLd = collectionHubJsonLd({
    path: '/vehicles',
    crumb: 'Shop by vehicle',
    text: pageText(await generateMetadata()),
    entries: vehicles ? makeEntries(vehicles) : null,
    listName: 'Shop by vehicle make',
  });
  return (
    <>
      <JsonLd data={jsonLd} />
      <VehiclesBrowser initialVehicles={vehicles} />
    </>
  );
}

/** One entry per make, A–Z, as the page's make chips list them. */
function makeEntries(vehicles: VehicleTile[]) {
  const makes = [...new Set(vehicles.map((v) => v.make.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return makes.map((make) => ({ name: make, path: vehicleMakePath(make) }));
}
