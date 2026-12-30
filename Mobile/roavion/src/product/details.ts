/**
 * Small display rules for the product page, matched to the website's product page.
 *
 * Pure: runs under `node --test`.
 */

/** The most of one item the page lets you add at once (the website's limit). */
export const MAX_QTY = 99;

/** Step the quantity, staying between 1 and the limit. */
export const stepQty = (qty: number, by: number): number => Math.min(MAX_QTY, Math.max(1, qty + by));

/** "2016–2023", "2020 onwards", "2020"; '' when unknown. */
export function formatFitYears(r?: { yearFrom?: number | null; yearTo?: number | null } | null): string {
  if (!r || r.yearFrom == null) return '';
  if (r.yearTo == null) return `${r.yearFrom} onwards`;
  if (r.yearTo === r.yearFrom) return String(r.yearFrom);
  return `${r.yearFrom}–${r.yearTo}`;
}

/** One listed car's years, found by the car's id. '' when not known: the car is shown without. */
export function yearsFor(
  vehicleId: string,
  rows?: { vehicle?: { _id?: string } | string | null; yearFrom?: number | null; yearTo?: number | null }[] | null,
): string {
  if (!vehicleId) return '';
  const row = (rows ?? []).find((r) => String(typeof r?.vehicle === 'object' ? r.vehicle?._id ?? '' : r?.vehicle ?? '') === vehicleId);
  return formatFitYears(row);
}

/** "Title – text" or "Title: text" split in two; anything else is all text. */
export function titledItem(item: string): { title: string; text: string } {
  const dash = item.includes(' – ') ? ' – ' : item.includes(' - ') ? ' - ' : null;
  if (dash) {
    const [title, ...rest] = item.split(dash);
    return { title: title.trim(), text: rest.join(dash).trim() };
  }
  const colon = item.match(/^([^:]{2,60}):\s+(.+)$/);
  return colon ? { title: colon[1].trim(), text: colon[2].trim() } : { title: '', text: item };
}
