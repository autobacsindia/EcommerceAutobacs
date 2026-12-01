/**
 * The customer's own profile and saved delivery addresses.
 *
 * Both routes are keyed on the signed-in user only (no :id), and the server
 * allow-lists what can change: name and phone here, the address fields in
 * utils/addressBook.js. The app never decides validity on its own — it mirrors
 * the rules for instant feedback and shows the server's sentence when it refuses.
 */
import { api } from './client';
import { toSavedAddress, type SavedAddress } from '../account/addressRules';

export { addressProblem, MAX_ADDRESSES, normaliseMobile, toSavedAddress, type SavedAddress } from '../account/addressRules';


export async function fetchAddresses(signal?: AbortSignal): Promise<SavedAddress[]> {
  const res = await api.get<{ addresses?: Record<string, unknown>[] }>('/profile/addresses', signal);
  return (res.addresses ?? []).map(toSavedAddress);
}

/** The server replaces the whole list, so every save sends all of them. */
export async function saveAddresses(addresses: SavedAddress[]): Promise<SavedAddress[]> {
  const res = await api.put<{ addresses?: Record<string, unknown>[] }>('/profile/addresses', {
    addresses: addresses.map(toSavedAddress),
  });
  return (res.addresses ?? []).map(toSavedAddress);
}

export async function updateProfile(input: { name: string; phone: string }): Promise<{ name: string; phone?: string }> {
  const body: Record<string, string> = { name: input.name.trim() };
  // An empty phone is left alone rather than wiping a number the server holds.
  if (input.phone.trim()) body.phone = input.phone.trim();
  const res = await api.put<{ user?: { name?: string; phone?: string } }>('/profile', body);
  return { name: res.user?.name ?? body.name, phone: res.user?.phone ?? body.phone };
}

