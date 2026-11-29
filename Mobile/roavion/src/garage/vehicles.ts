/**
 * "My vehicles": the cars a customer has saved on this phone, and which one is
 * theirs right now. The current one drives "fits my car" everywhere in the app
 * and opens in the 3D garage; the others are one tap away.
 *
 * Kept on the phone only (like the saved-products heart). It never touches the
 * cart or a price.
 *
 * Pure: runs under `node --test`.
 */

export interface Vehicle {
  make: string;
  model?: string;
}

export interface MyVehicles {
  /** Newest first. */
  list: Vehicle[];
  /** vehicleKey of the current vehicle, or null when the list is empty. */
  active: string | null;
}

/** Enough for a family's cars; keeps the saved value small (SecureStore warns past 2 KB). */
export const MAX_VEHICLES = 8;
const MAX_NAME = 60;

export const NO_VEHICLES: MyVehicles = { list: [], active: null };

const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

/** Same car whatever the spelling case: "Toyota hilux" = "toyota Hilux". */
export function vehicleKey(v: Vehicle): string {
  return `${norm(v.make)}|${norm(v.model)}`;
}

export function vehicleName(v: Vehicle): string {
  return v.model ? `${v.make} ${v.model}` : v.make;
}

/** A vehicle from anything (a saved value, an old app version): null if it is not one. */
export function cleanVehicle(value: unknown): Vehicle | null {
  if (!value || typeof value !== 'object') return null;
  const { make, model } = value as { make?: unknown; model?: unknown };
  if (typeof make !== 'string' || !make.trim()) return null;
  const m = typeof model === 'string' ? model.trim().slice(0, MAX_NAME) : '';
  return m ? { make: make.trim().slice(0, MAX_NAME), model: m } : { make: make.trim().slice(0, MAX_NAME) };
}

export function activeVehicle(state: MyVehicles): Vehicle | null {
  return state.list.find((v) => vehicleKey(v) === state.active) ?? null;
}

/**
 * Save a vehicle and make it the current one. Saving one already in the list
 * just switches to it (and brings it to the front). Past MAX_VEHICLES the
 * oldest is dropped — never the one just saved.
 */
export function addVehicle(state: MyVehicles, value: Vehicle): MyVehicles {
  const v = cleanVehicle(value);
  if (!v) return state;
  const key = vehicleKey(v);
  const list = [v, ...state.list.filter((x) => vehicleKey(x) !== key)].slice(0, MAX_VEHICLES);
  return { list, active: key };
}

/** Switch to a saved vehicle. Unknown keys change nothing. */
export function selectVehicle(state: MyVehicles, key: string): MyVehicles {
  return state.list.some((v) => vehicleKey(v) === key) ? { ...state, active: key } : state;
}

/** Forget a vehicle. If it was the current one, the newest remaining one takes over. */
export function removeVehicle(state: MyVehicles, key: string): MyVehicles {
  const list = state.list.filter((v) => vehicleKey(v) !== key);
  if (list.length === state.list.length) return state;
  const active = state.active === key || !list.some((v) => vehicleKey(v) === state.active) ? (list[0] ? vehicleKey(list[0]) : null) : state.active;
  return { list, active };
}

export function serializeVehicles(state: MyVehicles): string {
  return JSON.stringify(state);
}

/**
 * Read the saved list back. `legacy` is the single vehicle older app versions
 * saved; it becomes the first entry, so nobody loses their car on update.
 * Anything unreadable is dropped piece by piece and never crashes the app.
 */
export function parseVehicles(raw: string | null | undefined, legacy?: string | null): MyVehicles {
  const parse = (text: string | null | undefined): unknown => {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  let state = NO_VEHICLES;
  const data = parse(raw);
  if (data && typeof data === 'object' && Array.isArray((data as { list?: unknown }).list)) {
    const { list, active } = data as { list: unknown[]; active?: unknown };
    // Added oldest first so the saved order (newest first) comes back as it was.
    for (const item of [...list].reverse()) {
      const v = cleanVehicle(item);
      if (v) state = addVehicle(state, v);
    }
    if (typeof active === 'string') state = selectVehicle(state, active);
    return state;
  }
  const old = cleanVehicle(parse(legacy));
  return old ? addVehicle(state, old) : state;
}
