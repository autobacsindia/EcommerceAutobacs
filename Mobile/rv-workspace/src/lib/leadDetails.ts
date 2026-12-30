/** Editing a lead: which fields, and only what the person changed (RV web MetaLeadPanel). Pure, tested. */
import { isoOfWhen, type When } from './marketingForms';

type MetaField = 'name' | 'phone' | 'email' | 'salesPerson' | 'status' | 'campaign' | 'product' | 'followUp1' | 'followUp2';
export const META_FIELDS: { key: MetaField; label: string; long?: boolean }[] = [
  { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'E-mail' }, { key: 'salesPerson', label: 'Sales person' },
  { key: 'status', label: 'Status' }, { key: 'campaign', label: 'Campaign' }, { key: 'product', label: 'Product / form', long: true },
  { key: 'followUp1', label: 'Follow-up 1', long: true }, { key: 'followUp2', label: 'Follow-up 2', long: true },
];

/** The rest stays untouched, so the Google Sheet keeps owning it. */
export function changedOnly(was: Record<string, string>, now: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (was[k] ?? '')));
}

/** Facebook's `which_brand_are_you_interested_in?` to words. For showing only; saving uses the real name. */
export function readableLabel(raw: string): string {
  const text = raw.replace(/_+/g, ' ').replace(/\s+/g, ' ').replace(/\s+\?/g, '?').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : raw;
}

/** The lead's own date, only when it was changed. Emptied = no date (null), as on RV web. */
export function leadDateChange(was: string | null, now: When): { change: { leadDate?: string | null }; error?: string } {
  const at = isoOfWhen(now, was);
  if (at === undefined) return { change: {}, error: 'Pick a real date and time.' };
  return { change: at === (was ?? null) ? {} : { leadDate: at } };
}
