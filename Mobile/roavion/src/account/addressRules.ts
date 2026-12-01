/**
 * Saved-address rules, pure so they can be unit-tested (npm test).
 * Mirrors Back-end/server/utils/addressBook.js; the server stays the authority.
 */
import { firstAddressProblem } from '../deliveryAddress';

export interface SavedAddress {
  fullName: string;
  phone: string;
  houseNumber?: string;
  addressLine1: string;
  landmark?: string;
  city: string;
  state: string;
  postalCode: string;
  isDefault?: boolean;
}

/** Same cap as Back-end/server/utils/addressBook.js MAX_ADDRESSES. */
export const MAX_ADDRESSES = 10;

const FIELDS = ['fullName', 'phone', 'houseNumber', 'addressLine1', 'landmark', 'city', 'state', 'postalCode'] as const;

/** Only the fields the server keeps, trimmed; never `_id` or extra keys. */
export function toSavedAddress(raw: object): SavedAddress {
  const r = raw as Record<string, unknown>;
  const a: Record<string, string> = {};
  for (const f of FIELDS) a[f] = String(r[f] ?? '').trim();
  return {
    fullName: a.fullName,
    phone: a.phone,
    houseNumber: a.houseNumber || undefined,
    addressLine1: a.addressLine1,
    landmark: a.landmark || undefined,
    city: a.city,
    state: a.state,
    postalCode: a.postalCode,
    isDefault: r.isDefault === true,
  };
}

/** 10-digit Indian mobile, same normalising as the server (+91 / leading 0 allowed). */
export function normaliseMobile(value: string): string | null {
  let d = value.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/** Instant check mirroring utils/addressBook.js. Null = looks fine. */
export function addressProblem(a: SavedAddress): string | null {
  if (!a.fullName.trim()) return 'Please enter the full name.';
  if (!normaliseMobile(a.phone)) return 'Enter a valid 10-digit mobile number.';
  const street = firstAddressProblem(a);
  if (street) return street;
  if (!a.city.trim()) return 'Please enter the city.';
  if (!a.state.trim()) return 'Please enter the state.';
  if (!/^\d{6}$/.test(a.postalCode.trim())) return 'PIN code must be 6 digits.';
  return null;
}
