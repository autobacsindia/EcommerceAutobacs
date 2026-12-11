/** Shared bits for the enquiry screens: cache keys, state labels, dates. */
import type { QueryClient } from '@tanstack/react-query';
import type { EnquiryFilter, EnquiryState } from '../api';
import { colors } from '../theme';

export const enquiriesKey = (filter: EnquiryFilter) => ['enquiries', filter] as const;
export const enquiryKey = (id: string) => ['enquiry', id] as const;
export const refreshEnquiries = (qc: QueryClient) => qc.invalidateQueries({ queryKey: ['enquiries'] });

export const ENQUIRY_STATE: Record<EnquiryState, { label: string; fg: string; bg: string }> = {
  waiting: { label: 'Waiting for your price', get fg() { return colors.gold; }, get bg() { return colors.goldSoft; } },
  replied: { label: 'You replied', get fg() { return colors.green; }, get bg() { return colors.greenSoft; } },
  closed: { label: 'Closed', get fg() { return colors.muted; }, get bg() { return colors.page; } },
};

export const shortDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';

const SINGULAR: Record<string, string> = { pcs: 'piece', sets: 'set', pairs: 'pair', boxes: 'box', litres: 'litre', kg: 'kg', metres: 'metre' };
/** "sets" → "set", for "price per set". */
export const unitSingular = (unit: string) => SINGULAR[unit] ?? unit;
