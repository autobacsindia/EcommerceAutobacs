/**
 * "Ships from": the city the customer reads (RV web ShipsFrom.tsx). Pure, tested. The
 * server sends no block while the feature is off, and checks the city list, the supplier
 * and `rev` again on Confirm.
 */
import type { WorkShipsFrom } from '../api/types';

type Place = WorkShipsFrom['lines'][number]['places'][number];
export const placeKey = (itemId: string, p: Pick<Place, 'own' | 'supplierName'>) => `${itemId}|${p.own ? 'own' : p.supplierName}`;
/** The city shown: what was picked now, else what is confirmed, else the supplier's own. */
export const cityOf = (picked: Record<string, string>, itemId: string, p: Place) => picked[placeKey(itemId, p)] ?? (p.confirmedCity || p.suggestedCity);

export function shipsFromChoice(s: WorkShipsFrom, picked: Record<string, string>) {
  const open = s.lines.filter((l) => l.settable);
  const chosen = open.flatMap((l) => l.places.map((p) => ({ itemId: l.itemId, p, city: cityOf(picked, l.itemId, p) }))).filter((x) => x.city);
  return {
    places: chosen.map(({ itemId, p, city }) => ({ itemId, city, ...(p.own ? { own: true as const } : { supplierName: p.supplierName }) })),
    /** Something would change: Confirm is on. */
    changed: chosen.some((x) => x.city !== x.p.confirmedCity),
    /** A city is still to confirm. */
    missing: open.some((l) => !l.places.length || l.places.some((p) => !p.confirmedCity)),
  };
}

/** The list for one search word: the names that start with it first. */
export function findCities(cities: string[], word: string, max = 8): string[] {
  const w = word.trim().toLowerCase();
  if (!w) return cities.slice(0, max);
  const starts = cities.filter((c) => c.toLowerCase().startsWith(w));
  return [...starts, ...cities.filter((c) => !starts.includes(c) && c.toLowerCase().includes(w))].slice(0, max);
}
