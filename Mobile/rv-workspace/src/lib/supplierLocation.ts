/**
 * A supplier's location: state → district → town (RV web SupplierLocation.tsx and
 * lib/placeSearch.ts). Pure, tested. The server checks every pick again.
 */
import type { SupplierInput, SupplierLocation } from '../api/supply';

/** A state, perhaps a district, perhaps a town. */
export type LocationDraft = Pick<SupplierLocation, 'stateCode' | 'state'> & Partial<SupplierLocation>;
export type Named = { name: string; aka?: string[] };

const letters = (v: string) => v.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
const bySound = (v: string) => letters(v)
  .replace(/([bcdgjkpstz])h/g, '$1')
  .replace(/w/g, 'v')
  .replace(/ee/g, 'i')
  .replace(/oo/g, 'u')
  .replace(/y(?![aeiou])/g, 'i')
  .replace(/(.)\1+/g, '$1');
const names = (x: Named) => [x.name, ...(x.aka ?? [])];

/** Found by part of its name, an older name ("Calicut") or a close spelling; best first. */
export function findPlaces<P extends Named>(list: P[], typed: string, max = 12): P[] {
  const word = letters(typed);
  if (!word) return list.slice(0, max);
  const sound = bySound(typed);
  const rank = (x: P) => {
    if (names(x).some((n) => letters(n).startsWith(word))) return 0;
    if (names(x).some((n) => letters(n).includes(word))) return 1;
    return sound && names(x).some((n) => bySound(n).includes(sound)) ? 2 : 3;
  };
  return list.map((x) => ({ x, r: rank(x) })).filter((y) => y.r < 3).sort((a, b) => a.r - b.r).slice(0, max).map((y) => y.x);
}
/** May this be offered as a new town: two letters or more, and not there under any spelling. */
export const isNewPlace = (list: Named[], typed: string) => letters(typed).length > 1 && !list.some((x) => names(x).some((n) => bySound(n) === bySound(typed)));

/** "Adoor, Pathanamthitta, Kerala" */
export const locationLine = (l: Partial<SupplierLocation>) => [l.place === l.district ? '' : l.place, l.district, l.state].filter(Boolean).join(', ');

export const locationProblem = (touched: boolean, l: LocationDraft | null) => (touched && l && !l.districtCode ? 'Choose the district too, or clear the location.' : '');

/** The save body. Untouched, no location is sent, so no other edit can change it; picked, the old city is left out (the server sets it). */
export function withLocation(body: SupplierInput, touched: boolean, l: LocationDraft | null): SupplierInput {
  if (!touched) return body;
  if (!l) return { ...body, location: null, shipsFromCity: '' };
  const { shipsFromCity: _old, ...rest } = body;
  return { ...rest, location: { stateCode: l.stateCode, districtCode: l.districtCode ?? '', place: l.place ?? '' } };
}
