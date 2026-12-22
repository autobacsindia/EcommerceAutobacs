/** The Send order form: what must be filled in, and where a server refusal belongs. Pure; tests/shop.test.ts. */
import type { Billing, SendDetails, SendInput, Shipping } from './types';

export type SendForm = { shipping: Shipping; sameBilling: boolean; billing: Billing; note: string };
const NO_BILLING: Billing = { addressLine1: '', addressLine2: '', city: '', postalCode: '' };

export function startForm(d: SendDetails): SendForm {
  return {
    shipping: d.lastShippingAddress ?? { fullName: d.contact.name, phone: d.contact.phone, houseNumber: '', addressLine1: '', addressLine2: '', landmark: '', city: '', state: '', postalCode: '' },
    sameBilling: !d.lastBillingAddress,
    billing: d.lastBillingAddress ?? NO_BILLING,
    note: '',
  };
}

const trimAll = <T extends Record<string, string>>(o: T): T => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.trim()])) as T;

/** Errors by the server's own field names ("shippingAddress.city"). */
export function checkForm(f: SendForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const need = (group: string, o: Record<string, string>, names: Record<string, string>) => {
    for (const [k, message] of Object.entries(names)) if (!o[k].trim()) errors[`${group}.${k}`] = message;
    if (!/^\d{6}$/.test(o.postalCode.trim())) errors[`${group}.postalCode`] = 'Enter the 6-digit PIN code';
  };
  need('shippingAddress', f.shipping, { houseNumber: 'Enter the shop or building', addressLine1: 'Enter the street and area', city: 'Enter the city', state: 'Enter the state' });
  if (!f.sameBilling) need('billingAddress', f.billing, { addressLine1: 'Enter the street and area', city: 'Enter the city' });
  return errors;
}

export function toInput(f: SendForm, clientKey: string): SendInput {
  const note = f.note.trim();
  return { clientKey, shippingAddress: trimAll(f.shipping), ...(f.sameBilling ? {} : { billingAddress: trimAll(f.billing) }), ...(note ? { note } : {}) };
}
