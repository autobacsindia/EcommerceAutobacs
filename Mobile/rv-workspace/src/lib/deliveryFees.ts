/**
 * The delivery-fee rate card form (RV web components/admin/DeliveryFeesEditor.tsx):
 * procurement copies real courier rates in; the two on/off switches are admin-only
 * and are NEVER sent from here (the server refuses a non-admin save that names them).
 *
 * The phone computes no fee. Every value goes to the server exactly as typed; the
 * server parses and range-checks each one (a blank is refused, never saved as ₹0)
 * and checkout uses it on the very next cart. Pure, tested.
 */
import type { RateCard } from '../api/desk';

/** [path, label, hint] in the order the owner reads a courier bill — the web editor's FIELDS. */
export const RATE_FIELDS: { title: string; rows: [string, string, string][] }[] = [
  { title: 'Weight', rows: [['volumetricDivisor', 'Volumetric divisor (cm³ per kg)', 'L×W×H ÷ this. Air Line Express bill: 4500.']] },
  {
    title: 'Small parcels (courier)',
    rows: [
      ['courier.maxKg', 'Up to (kg)', 'Heavier carts go as freight.'],
      ['courier.slabKg', 'Slab size (kg)', 'Charged per started slab.'],
      ['courier.slabRate', 'Rate per slab (₹)', 'Delhivery / Trackon small-parcel rate.'],
    ],
  },
  {
    title: 'Freight (heavy / large)',
    rows: [
      ['freight.minimum', 'Minimum freight (₹)', ''],
      ['freight.docket', 'Docket (₹)', 'Shown as Docket / Processing fee.'],
      ['freight.otherCharges', 'Other charges (₹)', 'Added to Docket / Processing fee.'],
      ['freight.fuel', 'Fuel surcharge (₹)', ''],
      ['freight.hamaliPerKg', 'Hamali per kg (₹)', 'Shown as Handling fee.'],
    ],
  },
  {
    title: 'Dispatch point (for the distance)',
    rows: [
      ['origin.label', 'Name shown to customers', 'e.g. Delhi → "~1,260 km from Delhi".'],
      ['origin.pin', 'PIN code', ''],
      ['origin.lat', 'Latitude', 'Delhi: 28.6139'],
      ['origin.lng', 'Longitude', 'Delhi: 77.209'],
    ],
  },
  {
    title: 'Packing (₹ per item, by size class)',
    rows: [
      ['packing.small', 'Small', 'Box.'],
      ['packing.medium', 'Medium', 'Box.'],
      ['packing.large', 'Large', 'Wooden packing for lights etc.'],
      ['packing.xl', 'XL', 'Crate for body kits.'],
    ],
  },
  {
    title: 'Standard XL crate (when a body kit has no measured box)',
    rows: [
      ['xlBox.lengthCm', 'Length (cm)', 'Hyderabad bill: 208 × 70 × 85 cm → 276 kg.'],
      ['xlBox.breadthCm', 'Width (cm)', ''],
      ['xlBox.heightCm', 'Height (cm)', ''],
      ['xlBox.weightKg', 'Actual weight (kg)', 'The bigger of this and the size weight is charged.'],
    ],
  },
  {
    title: 'Other fees',
    rows: [
      ['remoteAreaFee', 'Remote area fee (₹)', 'Courier ODA charge, only for PINs on the remote list (admin keeps the list).'],
      ['paymentFeePercent', 'Razorpay fee (%)', 'Your real Razorpay rate.'],
      ['paymentFeeGstPercent', 'GST on Razorpay fee (%)', 'Added to the fee only when "GST on delivery fees" is off.'],
      ['paymentFeeMax', 'Maximum payment fee (₹)', 'The payment fee never goes above this. 0 = no limit.'],
      ['gstOnFees.percent', 'GST on delivery fees (%)', 'Used only if that switch is on.'],
    ],
  },
];

/** Fields typed as text (not numbers) — the rest get a decimal keypad. */
export const TEXT_FIELDS = new Set(['origin.label']);

export type RateForm = Record<string, string>;
export type BandRow = { upToKm: string; ratePerKg: string; slabRate: string };
export const MAX_BANDS = 10;

const get = (o: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((v, k) => (v == null ? undefined : (v as Record<string, unknown>)[k]), o);

export function toForm(c: RateCard): RateForm {
  const f: RateForm = {};
  for (const g of RATE_FIELDS) for (const [path] of g.rows) f[path] = String(get(c, path) ?? '');
  return f;
}

export function toBands(c: RateCard): BandRow[] {
  return c.distanceBands.map((b) => ({
    upToKm: b.upToKm == null ? '' : String(b.upToKm),
    ratePerKg: String(b.ratePerKg),
    slabRate: b.slabRate == null ? '' : String(b.slabRate),
  }));
}

/**
 * Form → the PUT body: the rates as typed (trimmed), the bands with the last one
 * open-ended, and NO switches (chargeAtCheckout / gstOnFees.enabled) — those are
 * admin-only and naming them makes the server refuse the whole save.
 */
export function toPayload(f: RateForm, bands: BandRow[]): Record<string, unknown> {
  const out: Record<string, unknown> = {
    distanceBands: bands.map((b, i) => ({
      upToKm: i === bands.length - 1 ? null : b.upToKm.trim(),
      ratePerKg: b.ratePerKg.trim(),
      slabRate: b.slabRate.trim() || null,
    })),
  };
  for (const [path, value] of Object.entries(f)) {
    const keys = path.split('.');
    let node = out;
    for (const k of keys.slice(0, -1)) {
      node[k] = (node[k] as Record<string, unknown>) || {};
      node = node[k] as Record<string, unknown>;
    }
    node[keys[keys.length - 1]] = value.trim();
  }
  return out;
}

/** Insert an empty band before the open-ended last one (copying its rates as a start). */
export function addBand(bands: BandRow[]): BandRow[] {
  if (bands.length >= MAX_BANDS || !bands.length) return bands;
  const last = bands[bands.length - 1];
  return [...bands.slice(0, -1), { upToKm: '', ratePerKg: last.ratePerKg || '', slabRate: last.slabRate || '' }, last];
}

/** Remove one band (never the open-ended last one, never the only one). */
export function removeBand(bands: BandRow[], i: number): BandRow[] {
  if (bands.length <= 1 || i === bands.length - 1) return bands;
  return bands.filter((_, j) => j !== i);
}

/**
 * The rate card has no version number on the server, so a save overwrites the
 * whole card. Before saving, the screen reads it again: if it changed since this
 * form was opened, the save stops and the person reloads (no silent overwrite of
 * someone else's rates).
 */
export function changedSince(openedAt: string | null, now: string | null): boolean {
  return (openedAt ?? '') !== (now ?? '');
}
