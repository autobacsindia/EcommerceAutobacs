/** Chip colours for server statuses (the label is always the server's). */
import type { Tone } from '../ui';

export const PROBLEM_TONE: Record<string, Tone> = { open: 'bad', trying: 'warn', resolved: 'ok' };

export const QUOTATION_TONE: Record<string, Tone> = {
  open: 'info', on_hold: 'warn', accepted: 'ok', cancelled: 'grey', expired: 'bad',
};

export const APPROVAL_TONE: Record<string, Tone> = {
  needed: 'warn', pending: 'warn', approved: 'ok', rejected: 'bad', not_needed: 'grey',
};
