import VehiclesBrowser from '@/components/vehicles/VehiclesBrowser';
import { getActiveVehicles } from '@/lib/vehiclesServer';

/**
 * /vehicles — server component. Fetches the vehicle list so every make and
 * /model/<slug> link is in the server HTML; the browser (chips + search) stays a
 * client component on top. Metadata lives in the sibling layout (buildPageMetadata).
 * Revalidates with the list itself (1h, see lib/vehiclesServer.ts).
 */
export default async function VehiclesPage() {
  return <VehiclesBrowser initialVehicles={await getActiveVehicles()} />;
}
