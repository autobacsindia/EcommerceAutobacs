/** Words and icons for a line of the Calls tab. Pure — tests/calls.test.ts. */
import type { CallHistoryItem } from '../api/types';
import { formatDuration } from '../calls/callState';

export type CallLine = {
  /** "Missed voice call", "Outgoing video call"… */
  label: string;
  /** Shown in red, like WhatsApp: a call to me that I did not pick up. */
  missed: boolean;
  /** The little arrow: incoming (down-left) or outgoing (up-right). */
  arrow: 'arrow-down' | 'arrow-up';
  /** "4:07", or '' when nobody talked. */
  duration: string;
};

export function callLine(c: Pick<CallHistoryItem, 'media' | 'direction' | 'outcome' | 'durationSec'>): CallLine {
  const what = c.media === 'video' ? 'video call' : 'voice call';
  const incoming = c.direction === 'incoming';
  const missed = incoming && (c.outcome === 'missed' || c.outcome === 'cancelled');
  let label: string;
  if (c.outcome === 'ringing' || c.outcome === 'ongoing') label = `${c.outcome === 'ringing' ? 'Ringing' : 'Ongoing'} ${what}`;
  else if (missed) label = `Missed ${what}`;
  else if (c.outcome === 'declined') label = incoming ? `Declined ${what}` : `${cap(what)} · declined`;
  else if (!incoming && (c.outcome === 'missed' || c.outcome === 'cancelled')) label = `${cap(what)} · no answer`;
  else if (c.outcome === 'failed') label = `${cap(what)} · couldn't connect`;
  else label = `${incoming ? 'Incoming' : 'Outgoing'} ${what}`;
  return {
    label,
    missed,
    arrow: incoming ? 'arrow-down' : 'arrow-up',
    duration: c.durationSec > 0 ? formatDuration(c.durationSec) : '',
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Keep only well-formed lines and drop repeats (pages can overlap while new calls arrive). */
export function mergeCallPages(pages: { calls: CallHistoryItem[] }[]): CallHistoryItem[] {
  const seen = new Set<string>();
  const out: CallHistoryItem[] = [];
  for (const p of pages) for (const c of p.calls) {
    if (!c?.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}
