/**
 * Model years per fitted vehicle (Product.vehicleFitYears on the backend).
 * Server rules live in Back-end/server/utils/vehicleFitYears.js; the checks here
 * only give staff the same message before they press Save — the server decides.
 *
 * yearTo === null means "onwards". No row for a vehicle = years not known, and
 * the vehicle is shown without years, exactly as before this field existed.
 */

export interface VehicleFitYear {
  vehicle: string | { _id: string };
  yearFrom: number;
  yearTo?: number | null;
}

/** What the admin form holds per vehicle: raw text from two inputs. */
export interface FitYearInput {
  from: string;
  to: string;
}

export const MIN_FIT_YEAR = 1950;
export const maxFitYear = (now: Date = new Date()) => now.getFullYear() + 1;

const vehicleId = (v: VehicleFitYear['vehicle']) => (typeof v === 'object' && v ? String(v._id) : String(v));

/** "2016–2023", "2020 onwards", "2020"; '' when unknown. */
export function formatFitYears(r?: { yearFrom?: number | null; yearTo?: number | null } | null): string {
  if (!r || r.yearFrom == null) return '';
  if (r.yearTo == null) return `${r.yearFrom} onwards`;
  if (r.yearTo === r.yearFrom) return String(r.yearFrom);
  return `${r.yearFrom}–${r.yearTo}`;
}

/** vehicle id → display label, for the storefront cards. */
export function fitYearLabels(rows?: VehicleFitYear[] | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows || []) {
    const label = formatFitYears(r);
    if (label) out.set(vehicleId(r.vehicle), label);
  }
  return out;
}

/** Saved rows → the admin form's per-vehicle inputs. */
export function toFitYearInputs(rows?: VehicleFitYear[] | null): Record<string, FitYearInput> {
  const out: Record<string, FitYearInput> = {};
  for (const r of rows || []) {
    if (r?.yearFrom == null) continue;
    out[vehicleId(r.vehicle)] = { from: String(r.yearFrom), to: r.yearTo == null ? '' : String(r.yearTo) };
  }
  return out;
}

const parseYear = (s: string): number | null | typeof NaN => {
  const t = s.trim();
  if (!t) return null;
  return /^\d{4}$/.test(t) ? Number(t) : NaN;
};

/**
 * Check the inputs for the ticked vehicles. Returns a plain message for the
 * first problem, or null when everything is fine (empty inputs are fine).
 */
export function fitYearInputError(
  selected: string[],
  inputs: Record<string, FitYearInput>,
  vehicleName: (id: string) => string,
  now: Date = new Date(),
): string | null {
  const max = maxFitYear(now);
  for (const id of selected) {
    const input = inputs[id];
    if (!input) continue;
    const from = parseYear(input.from);
    const to = parseYear(input.to);
    if (from === null && to === null) continue;
    const name = vehicleName(id);
    if (from === null) return `${name}: enter the first model year (the "from" year)`;
    for (const y of [from, to]) {
      if (y === null) continue;
      if (Number.isNaN(y) || y < MIN_FIT_YEAR || y > max) return `${name}: years must be 4 digits from ${MIN_FIT_YEAR} to ${max}`;
    }
    if (to !== null && to < from) return `${name}: the "to" year cannot be before the "from" year`;
  }
  return null;
}

/** Inputs → the payload the backend expects, only for ticked vehicles with a "from" year. */
export function toFitYearPayload(selected: string[], inputs: Record<string, FitYearInput>) {
  const rows: Array<{ vehicle: string; yearFrom: number; yearTo: number | null }> = [];
  for (const id of selected) {
    const input = inputs[id];
    const from = input ? parseYear(input.from) : null;
    if (from === null || Number.isNaN(from)) continue;
    const to = parseYear(input.to);
    rows.push({ vehicle: id, yearFrom: from as number, yearTo: to === null || Number.isNaN(to) ? null : (to as number) });
  }
  return rows;
}
