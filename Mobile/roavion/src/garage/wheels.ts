/**
 * Wheels and tyres in the 3D garage: the main thing customers change.
 *
 * A wheel setup is a LOOK, chosen in versions: the rim design, its finish, its
 * size, and the tyre type. The scene draws it in code, so the same choices work
 * on every car. It is not a product and carries no price.
 *
 * Pure: runs under `node --test`.
 */

export type WheelDesign = 'stock' | 'six-spoke' | 'five-spoke' | 'beadlock' | 'mesh';
export type WheelFinish = 'black' | 'gunmetal' | 'silver' | 'bronze';
export type WheelSize = 17 | 18 | 20;
export type TyreType = 'road' | 'all-terrain' | 'mud';

export interface WheelSetup {
  design: WheelDesign;
  finish: WheelFinish;
  size: WheelSize;
  tyre: TyreType;
}

export interface WheelChoice<K> {
  key: K;
  label: string;
  /** One line under the label: what this version is for. */
  note: string;
}

export const WHEEL_DESIGNS: WheelChoice<WheelDesign>[] = [
  { key: 'stock', label: 'Stock', note: 'As the car came' },
  { key: 'six-spoke', label: 'Trail 6', note: 'Six-spoke off-road' },
  { key: 'beadlock', label: 'Beadlock', note: 'Deep dish, bolt ring' },
  { key: 'five-spoke', label: 'Sport 5', note: 'Five-spoke road' },
  { key: 'mesh', label: 'Mesh 10', note: 'Ten-spoke premium' },
];

export const WHEEL_FINISHES: (WheelChoice<WheelFinish> & { hex: string })[] = [
  { key: 'black', label: 'Matte black', note: 'Hides brake dust', hex: '#1d1e20' },
  { key: 'gunmetal', label: 'Gunmetal', note: 'Dark grey metallic', hex: '#4b5056' },
  { key: 'silver', label: 'Silver', note: 'Bright alloy', hex: '#c3c7cb' },
  { key: 'bronze', label: 'Bronze', note: 'Rally style', hex: '#8c6a3c' },
];

export const WHEEL_SIZES: WheelChoice<WheelSize>[] = [
  { key: 17, label: '17"', note: 'Tall sidewall, comfy off-road' },
  { key: 18, label: '18"', note: 'All-rounder' },
  { key: 20, label: '20"', note: 'Low profile, road look' },
];

export const TYRE_TYPES: WheelChoice<TyreType>[] = [
  { key: 'road', label: 'Highway', note: 'Quiet on the road' },
  { key: 'all-terrain', label: 'All-terrain', note: 'Road and trail' },
  { key: 'mud', label: 'Mud-terrain', note: 'Big lugs for mud' },
];

/** The car's own wheels: the scene shows the model's wheels untouched. */
export const STOCK_WHEELS: WheelSetup = { design: 'stock', finish: 'black', size: 17, tyre: 'all-terrain' };

export type WheelField = keyof WheelSetup;

const has = <K>(list: WheelChoice<K>[], v: unknown): v is K => list.some((c) => c.key === v);

/** A wheel setup from anything (a saved build, an injected message): each bad field falls back alone. */
export function cleanWheels(value: unknown): WheelSetup {
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    design: has(WHEEL_DESIGNS, v.design) ? v.design : STOCK_WHEELS.design,
    finish: has(WHEEL_FINISHES, v.finish) ? v.finish : STOCK_WHEELS.finish,
    size: has(WHEEL_SIZES, v.size) ? v.size : STOCK_WHEELS.size,
    tyre: has(TYRE_TYPES, v.tyre) ? v.tyre : STOCK_WHEELS.tyre,
  };
}

export function isStockWheels(w: WheelSetup): boolean {
  return w.design === 'stock';
}

/** Change one field. A value that is not one of the versions changes nothing. */
export function setWheelField(w: WheelSetup, field: WheelField, value: unknown): WheelSetup {
  const next = cleanWheels({ ...w, [field]: value });
  return next[field] === value ? next : w;
}

/**
 * Picking a design on stock wheels starts from the finish that suits it
 * (beadlocks in black, mesh in silver), so the first tap already looks right.
 */
export function pickDesign(w: WheelSetup, design: WheelDesign): WheelSetup {
  if (!has(WHEEL_DESIGNS, design)) return w;
  if (!isStockWheels(w) || design === 'stock') return { ...w, design };
  const finish: WheelFinish = design === 'mesh' || design === 'five-spoke' ? 'silver' : design === 'beadlock' ? 'black' : 'gunmetal';
  const size: WheelSize = design === 'mesh' || design === 'five-spoke' ? 20 : 17;
  return { ...w, design, finish, size };
}

/** "Beadlock · Matte black · 17" · Mud-terrain", or "Stock wheels". */
export function wheelSummary(w: WheelSetup): string {
  if (isStockWheels(w)) return 'Stock wheels';
  const label = <K>(list: WheelChoice<K>[], k: K) => list.find((c) => c.key === k)?.label ?? '';
  return [label(WHEEL_DESIGNS, w.design), label(WHEEL_FINISHES, w.finish), label(WHEEL_SIZES, w.size), label(TYRE_TYPES, w.tyre)].join(' · ');
}

export function finishHex(w: WheelSetup): string {
  return WHEEL_FINISHES.find((f) => f.key === w.finish)?.hex ?? WHEEL_FINISHES[0].hex;
}
