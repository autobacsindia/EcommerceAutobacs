'use client';

/** The parts the two booking pages share: vehicle, price table, and the rule and key points. */
import Link from 'next/link';
import { formatCurrency } from '@/lib/utils';
import { PREORDER_KEY_POINTS, PREORDER_PLAIN_RULE } from '@/lib/legal/preOrderTerms';
import { PREORDER_TERMS_PATH } from '@/lib/preorder/preOrderSwitch';

export const input = 'w-full bg-obsidian-raised border border-hairline text-ink placeholder:text-ink-muted rounded-lg px-4 py-2.5 focus:outline-none focus:border-gold font-display text-sm';
export const label = 'mb-1 block text-sm text-ink/70 font-display';
export const card = 'bg-obsidian border border-hairline rounded-lg p-6';
export const title = 'font-display text-ink text-lg mb-4';

export const EMPTY_VEHICLE = { make: '', model: '', variant: '', year: '', modifications: '' };
export type VehicleDraft = typeof EMPTY_VEHICLE;

const VEHICLE_FIELDS = [
  ['make', 'Make', 'Toyota'],
  ['model', 'Model', 'Hilux'],
  ['variant', 'Variant', 'High 4x4 AT'],
  ['year', 'Year', '2025'],
] as const;

/** null when the vehicle is complete. The server checks it again. */
export function vehicleProblem(vehicle: VehicleDraft): string | null {
  for (const [field, name] of VEHICLE_FIELDS) if (!vehicle[field].trim()) return `Enter your vehicle's ${name.toLowerCase()}.`;
  if (!/^\d{4}$/.test(vehicle.year.trim())) return 'Enter the year your vehicle was made, e.g. 2025.';
  return vehicle.modifications.trim() ? null : 'Tell us about any changes made to your vehicle, or write "None".';
}

export function VehicleSection({ vehicle, onChange }: { vehicle: VehicleDraft; onChange: (v: VehicleDraft) => void }) {
  return (
    <section className={card}>
      <h2 className={title}>Your vehicle</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {VEHICLE_FIELDS.map(([field, name, example]) => (
          <div key={field}>
            <label htmlFor={`v-${field}`} className={label}>{name}</label>
            <input
              id={`v-${field}`} className={input} value={vehicle[field]} placeholder={`e.g. ${example}`}
              maxLength={field === 'year' ? 4 : 60} inputMode={field === 'year' ? 'numeric' : undefined}
              onChange={(e) => onChange({ ...vehicle, [field]: e.target.value })}
            />
          </div>
        ))}
        <div className="sm:col-span-2">
          <label htmlFor="v-mods" className={label}>Changes made to the vehicle</label>
          <textarea
            id="v-mods" rows={2} maxLength={500} className={input} value={vehicle.modifications}
            placeholder={'Lift kit, larger tyres, bumper… or write "None"'}
            onChange={(e) => onChange({ ...vehicle, modifications: e.target.value })}
          />
        </div>
      </div>
    </section>
  );
}

export function PriceSection({ price, token, balance, tokenPercent, note }: {
  price: number; token: number; balance: number; tokenPercent: number; note?: string;
}) {
  return (
    <section className={card} aria-label="Price">
      <dl className="space-y-2 font-display text-sm text-ink/80">
        <div className="flex justify-between"><dt>Price, GST included</dt><dd>{formatCurrency(price)}</dd></div>
        <div className="flex justify-between text-base font-bold text-ink"><dt>Token to pay now ({tokenPercent}%)</dt><dd>{formatCurrency(token)}</dd></div>
        <div className="flex justify-between"><dt>Balance before dispatch</dt><dd>{formatCurrency(balance)} plus freight</dd></div>
      </dl>
      <p className="mt-3 font-display text-sm font-bold text-ink">{PREORDER_PLAIN_RULE}</p>
      <p className="mt-2 font-display text-xs text-ink-muted">Freight, insurance and handling are billed at actual cost with the balance.{note && ` ${note}`}</p>
    </section>
  );
}

/** Plain information, no tick box: paying the 50% is the acceptance (Pre-Order Terms 14.1). */
export function BeforeYouPay() {
  return (
    <section className={card}>
      <h2 className={title}>Before you pay</h2>
      <ul className="list-disc space-y-2 pl-5 font-display text-sm leading-relaxed text-ink/80">
        {PREORDER_KEY_POINTS.map((point) => <li key={point}>{point}</li>)}
      </ul>
      <p className="mt-3 font-display text-sm">
        <Link href={PREORDER_TERMS_PATH} target="_blank" className="text-ink underline">Read the Pre-Order Terms</Link>
      </p>
    </section>
  );
}
