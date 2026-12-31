/**
 * The rules behind a product listing's sort and filter sheets: what each choice
 * means and what is asked of the server. Drawing lives in ListingControls.tsx.
 *
 * Pure: runs under `node --test`.
 */

/** Same choices as the website's search page. A leading "-" means highest / newest first. */
export const SORTS = [
  { key: '', label: 'Relevance' },
  { key: '-salesScore', label: 'Best Selling' },
  { key: '-createdAt', label: 'Newest' },
  { key: 'price', label: 'Price: low to high' },
  { key: '-price', label: 'Price: high to low' },
  { key: 'name', label: 'Name: A–Z' },
  { key: '-averageRating', label: 'Top rated' },
] as const;

/**
 * "-price" as the server reads it: `sortBy` + `order`. It ignores a `sort`
 * parameter, so sending the key as it is changed nothing on screen.
 */
export function sortParams(key: string | undefined): { sortBy: string; order: 'asc' | 'desc' } | null {
  const field = (key ?? '').replace(/^-/, '');
  if (!field) return null;
  return { sortBy: field, order: key!.startsWith('-') ? 'desc' : 'asc' };
}

/** The filter sheet's button. The server's backup search sends no total: never call that 0. */
export const showResultsLabel = (total: number | null | undefined): string =>
  total == null ? 'Show results' : `Show ${total} ${total === 1 ? 'result' : 'results'}`;

export interface Filters {
  sort: string;
  brands: string[];
  /** Category ids. */
  categories: string[];
  ratings: number[];
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  /** Restrict to parts that fit the car saved in the garage. */
  fitsMyCar: boolean;
  /** Another car, picked in the filter sheet. Never on together with `fitsMyCar`. */
  vehicleMake: string;
  vehicleModel: string;
}

export const EMPTY_FILTERS: Filters = {
  sort: '', brands: [], categories: [], ratings: [], inStock: false, fitsMyCar: false, vehicleMake: '', vehicleModel: '',
};

/** How many filters are on — drives the badge, so the customer can tell. */
export function activeFilterCount(f: Filters): number {
  return (
    f.brands.length +
    f.categories.length +
    f.ratings.length +
    (f.minPrice != null || f.maxPrice != null ? 1 : 0) +
    (f.inStock ? 1 : 0) +
    (f.fitsMyCar || f.vehicleMake ? 1 : 0)
  );
}

export const toggle = <T,>(list: T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

/** "Only parts for my car" on or off. It replaces a car picked by hand. */
export const toggleMyCar = (f: Filters): Filters => ({ ...f, fitsMyCar: !f.fitsMyCar, vehicleMake: '', vehicleModel: '' });

/** Pick a make (again = all makes). The model belonged to the old make, so it goes. */
export const pickMake = (f: Filters, make: string): Filters => ({
  ...f, fitsMyCar: false, vehicleMake: f.vehicleMake === make ? '' : make, vehicleModel: '',
});

export const pickModel = (f: Filters, model: string): Filters => ({
  ...f, vehicleModel: f.vehicleModel === model ? '' : model,
});

/** Which car to ask the server about: the saved one, else the picked one, else the page's own. */
export function vehicleQuery(
  f: Filters,
  garage: { make: string; model?: string } | null,
  page: { vehicleMake?: string; vehicleModel?: string } = {},
): { vehicleMake?: string; vehicleModel?: string } {
  if (f.fitsMyCar && garage) return { vehicleMake: garage.make, vehicleModel: garage.model || undefined };
  if (f.vehicleMake) return { vehicleMake: f.vehicleMake, vehicleModel: f.vehicleModel || undefined };
  return { vehicleMake: page.vehicleMake, vehicleModel: page.vehicleModel };
}

export interface CategoryOption { id: string; label: string; parentId: string | null; count: number }

/** Is this department, or one of its sub-departments, picked? */
export const hubIsOn = (selected: string[], hub: string, all: CategoryOption[]): boolean =>
  selected.includes(hub) || all.some((c) => c.parentId === hub && selected.includes(c.id));

/** Tap a department: on = the whole department; again = it and its sub-departments off. */
export function toggleHub(selected: string[], hub: string, all: CategoryOption[]): string[] {
  if (!hubIsOn(selected, hub, all)) return [...selected, hub];
  const family = new Set([hub, ...all.filter((c) => c.parentId === hub).map((c) => c.id)]);
  return selected.filter((id) => !family.has(id));
}

/**
 * Tap a sub-department. The server adds categories together, so the whole
 * department has to come off for the list to narrow; it comes back when the last
 * sub-department is taken off again.
 */
export function toggleChild(selected: string[], child: CategoryOption, all: CategoryOption[]): string[] {
  const hub = child.parentId;
  const next = toggle(selected, child.id).filter((id) => id !== hub);
  if (!hub || hubIsOn(next, hub, all)) return next;
  return [...next, hub];
}
