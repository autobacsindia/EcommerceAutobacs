import { VEHICLE_PAGE_SIZE } from '@/lib/vehiclePaging';

/**
 * The product query a /model/[slug] listing issues — shared by the server
 * component (which pre-renders the default view into the HTML) and the client
 * listing (which refetches it and handles every sorted/filtered view).
 *
 * No 'use client' on purpose: page.tsx must be able to CALL these.
 *
 * Server and client MUST build the same query for the default view, otherwise
 * the client's silent refetch would swap the server's grid for a different one.
 * Same contract as lib/categoryProducts.ts, for the same reason: the listing
 * reads useSearchParams(), so without a server pre-render the HTML carried
 * "Loading products..." and not one product link.
 */

/** Sort dropdown value → backend `sortBy`/`order`. `date` is the default view. */
export const VEHICLE_SORT_MAP: Record<string, { sortBy: string; order: 'asc' | 'desc' }> = {
  date: { sortBy: 'createdAt', order: 'desc' },
  price_asc: { sortBy: 'price', order: 'asc' },
  price_desc: { sortBy: 'price', order: 'desc' },
  name_asc: { sortBy: 'name', order: 'asc' },
  rating: { sortBy: 'averageRating', order: 'desc' },
};

export interface VehicleListingQuery {
  page: number;
  sort?: string;
  category?: string;
}

/**
 * Options for `vehicleService.getVehicleProducts` / the by-vehicle endpoint.
 * `limit` is always VEHICLE_PAGE_SIZE — the list is bounded whatever the URL says.
 */
export function vehicleProductsParams({ page, sort, category }: VehicleListingQuery) {
  const s = VEHICLE_SORT_MAP[sort || 'date'] ?? VEHICLE_SORT_MAP.date;
  return {
    page: Math.max(1, Math.floor(page) || 1),
    limit: VEHICLE_PAGE_SIZE,
    ...(category ? { category } : {}),
    sortBy: s.sortBy,
    order: s.order,
  };
}

/** True when the URL asks for the view the server pre-rendered (no sort, no category). */
export function isDefaultVehicleView(params: { get(name: string): string | null }): boolean {
  const sort = params.get('sort');
  return (!sort || sort === 'date') && !params.get('category');
}

/** What the server hands the client listing for the view it pre-rendered. */
export interface VehicleListingSeed<P = Record<string, unknown>> {
  /** The listing page these products are for — a seed only applies to its own page. */
  page: number;
  products: P[];
  total: number;
}
