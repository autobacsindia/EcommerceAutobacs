/**
 * What the 3D showroom can fit on each car.
 *
 * A "slot" is one place on the car a part goes (front bumper, roof, bed…). Each
 * slot lists real products by an existing shop category, filtered to the car, so
 * the showroom never invents a catalogue of its own.
 *
 * Only cars listed here have a showroom. Adding a car = one entry below plus its
 * 3D drawing in `showroom/scene.src.js`.
 *
 * Pure: runs under `node --test`.
 */

export type SlotGroup = 'style' | 'protection' | 'utility';

export const SLOT_GROUPS: { key: SlotGroup; label: string }[] = [
  { key: 'style', label: 'Style' },
  { key: 'protection', label: 'Protection' },
  { key: 'utility', label: 'Utility' },
];

/** One version (shape) of a part, as the 3D garage draws it. */
export interface PartVersion {
  key: string;
  label: string;
}

/** How a part is finished. Black powder coat is how parts come; not every part has every finish. */
export type PartFinish = 'black' | 'silver' | 'body';

export const PART_FINISHES: { key: PartFinish; label: string; hex: string | null }[] = [
  { key: 'black', label: 'Black', hex: '#161718' },
  { key: 'silver', label: 'Stainless', hex: '#cdd1d4' },
  // Body colour follows the car's paint, so its swatch is drawn from the paint.
  { key: 'body', label: 'Body colour', hex: null },
];

export interface Slot {
  /** Also the part's name inside the 3D scene and the shop category slug. */
  key: string;
  label: string;
  group: SlotGroup;
  /** Ionicons name for the slot chip. */
  icon: string;
  /** Slots that cannot be fitted together with this one (a canopy fills the bed). */
  excludes: string[];
  /** The shapes this part comes in; the first is the one fitted when nothing else is picked. */
  versions: PartVersion[];
  /** Finishes it comes in (none: one look only); the first is the default. */
  finishes: PartFinish[];
}

/** A version of the car itself (generation), as the customer knows it. */
export interface CarVariant {
  key: string;
  label: string;
  note: string;
}

export interface PaintColour {
  key: string;
  label: string;
  hex: string;
}

export interface ShowroomCar {
  /** Vehicle slug, as the API has it. */
  slug: string;
  make: string;
  model: string;
  slots: Slot[];
  paints: PaintColour[];
  /** The car's own versions; the first is the 3D body shown. */
  variants: CarVariant[];
}

const HILUX: ShowroomCar = {
  slug: 'toyota-hilux',
  make: 'Toyota',
  model: 'Hilux',
  slots: [
    {
      key: 'roll-bar', label: 'Roll bar', group: 'style', icon: 'git-network-outline', excludes: ['canopy'],
      versions: [{ key: 'sports-bar', label: 'Sports bar + LED' }, { key: 'braced', label: 'Braced hoop' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'fender-flare', label: 'Fender flares', group: 'style', icon: 'ellipse-outline', excludes: [],
      versions: [{ key: 'slim', label: 'Slim' }, { key: 'pocket', label: 'Pocket, bolted' }],
      finishes: ['black', 'body'],
    },
    {
      key: 'bonnet-hood', label: 'Bonnet', group: 'style', icon: 'triangle-outline', excludes: [],
      versions: [{ key: 'scoop', label: 'Scoop' }, { key: 'vented', label: 'Twin vents' }],
      finishes: ['body', 'black'],
    },
    {
      key: 'bumper', label: 'Bumpers', group: 'protection', icon: 'shield-outline', excludes: [],
      versions: [{ key: 'bull-bar', label: 'Bull bar' }, { key: 'winch-bumper', label: 'Winch bumper' }, { key: 'nudge-bar', label: 'Nudge bar' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'side-step', label: 'Side steps', group: 'protection', icon: 'remove-outline', excludes: [],
      versions: [{ key: 'board', label: 'Flat board' }, { key: 'tube', label: 'Round tube' }, { key: 'slider', label: 'Rock slider' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'snorkel', label: 'Snorkel', group: 'protection', icon: 'water-outline', excludes: [],
      versions: [{ key: 'ram-head', label: 'Ram head' }, { key: 'pre-cleaner', label: 'Pre-cleaner' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'lift-kit', label: 'Lift kit', group: 'utility', icon: 'arrow-up-outline', excludes: [],
      versions: [{ key: '2-inch', label: '2 inch' }, { key: '3-inch', label: '3 inch' }],
      finishes: [],
    },
    {
      key: 'roof-rack', label: 'Roof rack', group: 'utility', icon: 'grid-outline', excludes: [],
      versions: [{ key: 'platform', label: 'Platform' }, { key: 'basket', label: 'Basket' }, { key: 'bars', label: 'Cross bars' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'roller-shutter', label: 'Roller shutter', group: 'utility', icon: 'reorder-four-outline', excludes: ['canopy'],
      versions: [{ key: 'standard', label: 'Standard' }, { key: 'bars', label: 'With load bars' }],
      finishes: ['black', 'silver'],
    },
    {
      key: 'canopy', label: 'Canopy', group: 'utility', icon: 'cube-outline', excludes: ['roll-bar', 'roller-shutter'],
      versions: [{ key: 'hardtop', label: 'Hardtop' }, { key: 'sport-lid', label: 'Sport lid' }],
      finishes: ['body', 'black'],
    },
    {
      key: 'winch', label: 'Winch', group: 'utility', icon: 'sync-outline', excludes: [],
      versions: [{ key: 'synthetic', label: 'Synthetic rope' }, { key: 'steel', label: 'Steel cable' }],
      finishes: [],
    },
  ],
  paints: [
    { key: 'red', label: 'Red', hex: '#a3151c' },
    { key: 'white', label: 'White', hex: '#f4f4f2' },
    { key: 'silver', label: 'Silver', hex: '#b9bdbf' },
    { key: 'grey', label: 'Grey', hex: '#5b6064' },
    { key: 'black', label: 'Black', hex: '#17191a' },
  ],
  // One 3D body for now. A Travo (new generation) needs its own 3D model; add it
  // here with that model and the garage shows a Revo/Travo switch again.
  variants: [],
};

/** Shown in the 3D garage: only the Hilux is built so far. */
export const MORE_MODELS_NOTE = 'More models coming soon';

const CARS: ShowroomCar[] = [HILUX];

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

export function showroomCarBySlug(slug: string | null | undefined): ShowroomCar | null {
  return CARS.find((c) => c.slug === norm(slug)) ?? null;
}

/**
 * The showroom for a saved garage car, if that car has one. A model name that
 * starts with the showroom car's ("Hilux Revo", "Hilux Travo") gets that car too.
 */
export function showroomCarFor(make: string | null | undefined, model: string | null | undefined): ShowroomCar | null {
  const m = norm(model);
  return CARS.find((c) => norm(c.make) === norm(make) && (m === norm(c.model) || m.startsWith(`${norm(c.model)} `))) ?? null;
}

/** The car a customer with no matching garage car is offered to try. */
export const DEFAULT_SHOWROOM_CAR = HILUX;

export function slotsInGroup(car: ShowroomCar, group: SlotGroup): Slot[] {
  return car.slots.filter((s) => s.group === group);
}

export function findSlot(car: ShowroomCar, key: string): Slot | null {
  return car.slots.find((s) => s.key === key) ?? null;
}
