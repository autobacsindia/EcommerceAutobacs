/** Muting a chat, as on WhatsApp: 8 hours, 1 week or always. Pure — tests/chatExtras.test.ts. */
import type { Channel } from '../api/types';
import { clock, dayLabel } from './format';

export type MuteChoice = { label: string; hours: number | null };
export const MUTE_CHOICES: readonly MuteChoice[] = [
  { label: '8 hours', hours: 8 },
  { label: '1 week', hours: 7 * 24 },
  { label: 'Always', hours: null },
];

export const muteUntil = (hours: number, now: number = Date.now()): string => new Date(now + hours * 3_600_000).toISOString();

export const isMuted = (c: Pick<Channel, 'notify'>): boolean => c.notify === 'off';

/** "Muted until Today, 5:30 pm" ('' when it is not muted for a time). */
export function mutedLine(c: Pick<Channel, 'notify' | 'mutedUntil'>, now: Date = new Date()): string {
  if (!isMuted(c) || !c.mutedUntil) return '';
  const day = dayLabel(c.mutedUntil, now);
  return `Muted until ${day === 'Today' ? 'today' : day}, ${clock(new Date(c.mutedUntil))}.`;
}
