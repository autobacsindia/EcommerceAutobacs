/**
 * Customers' phone calls to the business number (Exotel) — the shapes of
 * GET /staff/calls (Back-end services/calls/callLogService.js) and the same words
 * as RV web's Calls page (components/staff/calls/callTypes.ts).
 * Tested in tests/calls.test.ts.
 */
import type { Tone } from '../ui';

export type CallStatus = 'ringing' | 'answered' | 'missed';
export type CallPerson = { id: string; name: string };

export type CallRow = {
  id: string;
  phone: string;
  customerName: string;
  leadId: string | null;
  status: CallStatus;
  durationSec: number;
  startedAt: string;
  agent: CallPerson | null;
  /** The number Exotel rang when it matches nobody's panel login. */
  agentPhone: string | null;
  /** How many phones were rung. Absent from an older server. */
  rungCount?: number;
  usualAgent: CallPerson | null;
  callback: {
    needed: boolean;
    owner: CallPerson | null;
    /** Call back by; absent from an older server. */
    dueAt?: string | null;
    late?: boolean;
    attempts?: number;
    /** Calls back nobody picked up. */
    noAnswer?: { count: number; at: string; byName: string } | null;
    doneAt: string | null;
    doneByName: string;
    how: 'button' | 'answered_later' | 'called_again' | null;
  };
  /** Who follows this customer up, once somebody answered them. */
  customerOwner?: CallPerson | null;
  hasRecording: boolean;
  canPlay: boolean;
  canMarkCalledBack: boolean;
};

export type CallPage = { calls: CallRow[]; nextCursor: string | null; seesAll: boolean };
export type CallSummary = { toCallBack: number; missedToday: number; answeredToday: number; seesAll: boolean };
export type CallPersonChoice = { userId: string; name: string; head: boolean };

export type CallView = 'callback' | 'calls';
export type CallStatusFilter = '' | 'answered' | 'missed';
export type CallListOpts = { view: CallView; status?: CallStatusFilter; agent?: string; cursor?: string | null };

export const STATUS_TEXT: Record<CallStatus, string> = {
  ringing: 'On the line now',
  answered: 'Answered',
  missed: 'Missed',
};

export const STATUS_TONE: Record<CallStatus, Tone> = {
  ringing: 'info',
  answered: 'ok',
  missed: 'bad',
};

/** The list's address: the status filter only on "All calls", the person only for those who see everyone. */
export function callListPath({ view, status, agent, cursor }: CallListOpts, seesAll: boolean): string {
  const qs = new URLSearchParams({ view });
  if (view === 'calls' && status) qs.set('status', status);
  if (seesAll && agent) qs.set('agent', agent);
  if (cursor) qs.set('cursor', cursor);
  return `/staff/calls?${qs}`;
}

/** 185 → "3 min 5 s"; 0 → "" (nothing to say). */
export function talkTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (!s) return '';
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (!m) return `${r} s`;
  return r ? `${m} min ${r} s` : `${m} min`;
}

/** Who took / was rung for the call, in words. */
export function whoLine(c: Pick<CallRow, 'agent' | 'agentPhone' | 'rungCount' | 'status'>): string {
  if (c.agent) return c.status === 'answered' ? `Answered by ${c.agent.name}` : `Rang ${c.agent.name}`;
  if (c.agentPhone) return `Rang ${c.agentPhone} (no panel login has this number)`;
  if (c.status === 'answered') return 'Answered, but Exotel did not say by whom';
  if (c.status === 'missed') {
    return c.rungCount && c.rungCount > 1 ? `Rang ${c.rungCount} people, nobody answered` : 'Hung up before anyone was rung';
  }
  return '';
}

/** How a missed call was closed, in words. */
export function callbackDoneLine(c: Pick<CallRow, 'callback'>): string {
  if (c.callback.needed || !c.callback.how) return '';
  if (c.callback.how === 'called_again') return 'They rang again: see the newer missed call';
  const who = c.callback.doneByName ? ` by ${c.callback.doneByName}` : '';
  return c.callback.how === 'answered_later' ? `They got through later${who}` : `Called back${who}`;
}

/** "To call back — Anu" / "To call back — anyone in sales" / '' */
export function callbackOwnerLine(c: Pick<CallRow, 'callback'>): string {
  if (!c.callback.needed) return '';
  return `To call back — ${c.callback.owner ? c.callback.owner.name : 'anyone in sales'}`;
}

/** "They tried 3 times · call back is late", or ''. */
export function urgencyLine(c: Pick<CallRow, 'callback'>): string {
  const { needed, attempts, late, noAnswer } = c.callback;
  if (!needed) return '';
  return [attempts && attempts > 1 ? `They tried ${attempts} times` : '', noAnswer ? `We called back ${noAnswer.count === 1 ? 'once' : `${noAnswer.count} times`}, no answer` : '', late ? 'Call back is late' : ''].filter(Boolean).join(' · ');
}
