/**
 * "Customer needs an installer": the wording and the form start, shared by the card
 * on an order and Operations' list. What anyone may do is the server's (`can`).
 */
import type { InstallerDetails, InstallerRequest, InstallerSearch } from '../api/ops';
import type { InstallerRow } from './installerForm';

export const INSTALLER_CHIP: Record<InstallerSearch, { label: string; tone: 'warn' | 'info' | 'ok' }> = {
  needed: { label: 'Installer needed', tone: 'warn' },
  found: { label: 'Installer found', tone: 'info' },
  done: { label: 'Fitting done', tone: 'ok' },
};

/** +919847012345 → 98470 12345, the way staff read a number out. */
export const readablePhone = (phone: string) => phone.replace(/^\+91(\d{5})(\d{5})$/, '$1 $2');

/** What Operations' form opens with. They opened it to write an installer down, so it starts on Found. */
export function detailsStart(r: InstallerRequest): InstallerDetails {
  const i = r.installer;
  return {
    status: r.status === 'needed' ? 'found' : r.status,
    name: i?.name ?? '', phone: readablePhone(i?.phone ?? ''), place: i?.place ?? '', date: i?.date ?? '',
    note: r.operationsNote, installerId: i?.installerId ?? null,
    workshop: i?.workshop ?? '', address: i?.address ?? '',
  };
}

/** One picked from our own installer list fills the form. */
export const pickedDetails = (i: InstallerRow & { address?: string }): Pick<InstallerDetails, 'installerId' | 'name' | 'phone' | 'place'> => ({
  installerId: i._id, name: i.name, phone: readablePhone(i.phone ?? ''),
  place: [i.address, i.city, i.state].filter(Boolean).join(', ').slice(0, 200),
});
