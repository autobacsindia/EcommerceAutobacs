/**
 * The marketing Leads sheet's rules and words, as RV web has them
 * (Front-end/web/src/lib/{leads,leadJourney}.ts, admin/leads). Pure, tested in
 * tests/siteLeads.test.ts. The server decides every step; these only pick which
 * buttons to offer, and its refusals are shown in its own words.
 * Leads are never assigned by the app: a person picks each one.
 */
import { rupees, statusLabel } from './format';
import { LEAD_SOURCE_LABELS } from './marketingTables';

export type LeadStatusValue = 'new' | 'contacted' | 'qualified' | 'won' | 'lost';
export type Rep = { _id: string; name: string; isActive?: boolean };
export type ContactType = 'call' | 'note' | 'email';

type Ref = { _id: string; name?: string; orderNumber?: string } | string | null | undefined;
export type LeadSource = { type: string; ref?: unknown; refModel?: string; capturedAt?: string; snapshot?: Record<string, unknown> | null };
export type LeadActivity = { _id?: string; type: string; by?: Ref; rep?: Ref; at: string; notes?: string };
export type LeadCycle = {
  startedAt?: string; closedAt?: string; outcome?: string; assignedRep?: Ref; convertedOrder?: Ref; lostReason?: string; sources?: LeadSource[];
};
export type SiteLead = {
  _id: string; name?: string; email?: string | null; phone?: string | null;
  sources?: LeadSource[]; primarySource?: string; status: string;
  assignedRep?: { _id: string; name?: string; isActive?: boolean } | null;
  lastContactedAt?: string | null; nextFollowUpAt?: string | null; lostReason?: string;
  leadScore?: number; hasPurchased?: boolean;
  linkedUser?: { _id: string; name?: string; paidOrderCount?: number; firstPurchaseAt?: string | null; lastOrderAt?: string | null; totalSpentPaise?: number } | null;
  activities?: LeadActivity[];
  convertedOrder?: { _id: string; orderNumber?: string; totalAmount?: number; status?: string } | null;
  reopenCount?: number; cycleStartedAt?: string; cycles?: LeadCycle[]; createdAt: string;
};
export type LeadOrder = { _id: string; orderNumber?: string; totalAmount: number; status: string; paymentStatus?: string; cancelledBy?: string | null; createdAt: string };

// ── status ───────────────────────────────────────────────────────────────────

const FORWARD: Record<string, LeadStatusValue[]> = { new: ['contacted', 'qualified', 'lost'], contacted: ['qualified', 'lost'], qualified: ['lost'] };
/** The steps to offer: forward only, or lost. Won comes from a paid order, and won or lost is final. */
export const nextStatuses = (status: string): LeadStatusValue[] => FORWARD[status] ?? [];

/** RV web's bulk choices. */
export const BULK_STATUSES = ['contacted', 'qualified', 'lost'] as const;
/** The server's limit for one bulk request. */
export const MAX_BULK_LEADS = 200;

const n = (count: number) => `${count} lead${count === 1 ? '' : 's'}`;
export function bulkClaimText(r: { claimed?: string[]; skipped?: string[] }, rep: string): string {
  const skipped = r.skipped?.length ?? 0;
  return `${n(r.claimed?.length ?? 0)} claimed for ${rep}.${skipped ? ` ${n(skipped)} skipped: already claimed by someone.` : ''}`;
}
export function bulkStatusText(r: { successful?: string[]; failed?: string[]; blocked?: string[] }, label: string): string {
  const [blocked, failed] = [r.blocked?.length ?? 0, r.failed?.length ?? 0];
  return [
    `${n(r.successful?.length ?? 0)} marked ${label.toLowerCase()}.`,
    blocked ? `${n(blocked)} skipped: that step is not allowed from where they are now.` : '',
    failed ? `${n(failed)} could not be changed.` : '',
  ].filter(Boolean).join(' ');
}

// ── who they are ─────────────────────────────────────────────────────────────

/** RV web displayEmail: internal `.invalid` addresses are never shown. */
export const realEmail = (email?: string | null): string => {
  const e = (email ?? '').trim();
  return /@[^@\s]+\.invalid$/i.test(e) ? '' : e;
};

/** RV web customerBadge. */
export function customerBadge(l: { hasPurchased?: boolean; reopenCount?: number }): string | null {
  if (l.hasPurchased && l.reopenCount) return 'Returning customer';
  if (l.reopenCount) return 'Reopened';
  return l.hasPurchased ? 'Customer' : null;
}

/** The server's own totals. RV web's VIP mark starts at ₹50,000 (VIP_MIN_SPENT_PAISE). */
export function customerValue(u: SiteLead['linkedUser'], day: (d: string) => string): { vip: boolean; lines: string[] } | null {
  if (!u?.paidOrderCount) return null;
  return {
    vip: (u.totalSpentPaise ?? 0) >= 50_00_000,
    lines: [
      `${rupees((u.totalSpentPaise ?? 0) / 100)} spent · ${u.paidOrderCount} paid order${u.paidOrderCount === 1 ? '' : 's'}`,
      [u.firstPurchaseAt ? `first ${day(u.firstPurchaseAt)}` : '', u.lastOrderAt ? `last ${day(u.lastOrderAt)}` : ''].filter(Boolean).join(' · '),
    ].filter(Boolean),
  };
}

// ── journey (port of RV web lib/leadJourney.ts buildJourney) ─────────────────

export type JourneyEvent = { at: number; kind: 'signal' | 'order' | 'activity'; title: string; detail?: string };
export type JourneyCycle = { cycleNo: number; outcome: string; rep?: string; lostReason?: string; events: JourneyEvent[] };

const ACTIVITY: Record<string, string> = {
  note: 'Note', call: 'Call', email: 'Email', sms: 'SMS', status_change: 'Status changed', claim: 'Claimed', assignment: 'Owner changed', conversion: 'Bought',
};
const ts = (v: string | null | undefined, fallback = 0) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : fallback; };
const nameOf = (r: Ref) => (r && typeof r === 'object' ? r.name : undefined);
const refId = (r: unknown): string | undefined => (typeof r === 'string' ? r : r && typeof r === 'object' && '_id' in r ? String((r as { _id: unknown })._id) : undefined);

const CANCELLED_BY: Record<string, string> = { admin: 'by admin', customer: 'by customer', system: 'automatically' };
/** "by customer, was paid" for an order_cancelled signal. */
export function cancelNote(snapshot: Record<string, unknown> | null | undefined): string {
  if (!snapshot) return '';
  const by = snapshot.cancelledBy;
  return [CANCELLED_BY[String(by)] ?? '', snapshot.wasPaid ? 'was paid' : ''].filter(Boolean).join(', ');
}
export const sourceName = (type: string) => LEAD_SOURCE_LABELS[type] ?? statusLabel(type);

/**
 * Signals, contacts and orders in one line of time, newest first, grouped by
 * sales cycle. A signal belongs to its own cycle; a contact to the cycle open at
 * that time; an order to the latest cycle that names it, else by its date.
 */
export function leadJourney(lead: SiteLead, orders: LeadOrder[] = []): JourneyCycle[] {
  const archived = lead.cycles ?? [];
  type Win = JourneyCycle & { start: number };
  const wins: Win[] = archived.map((c, i) => ({ cycleNo: i + 1, outcome: c.outcome ?? 'lost', start: ts(c.startedAt), rep: nameOf(c.assignedRep), lostReason: c.lostReason, events: [] }));
  const live: Win = {
    cycleNo: (lead.reopenCount ?? archived.length) + 1,
    outcome: lead.status === 'won' || lead.status === 'lost' ? lead.status : 'open',
    start: ts(lead.cycleStartedAt, ts(lead.createdAt)), rep: lead.assignedRep?.name, lostReason: lead.lostReason, events: [],
  };
  wins.push(live);

  const orderWin = new Map<string, Win>();
  const link = (sources: LeadSource[] | undefined, converted: unknown, w: Win) => {
    for (const s of sources ?? []) {
      const id = s.refModel === 'Order' ? refId(s.ref) : undefined;
      if (id) orderWin.set(id, w);
      w.events.push({ at: ts(s.capturedAt), kind: 'signal', title: sourceName(s.type), detail: s.type === 'order_cancelled' ? cancelNote(s.snapshot) || undefined : undefined });
    }
    const id = refId(converted);
    if (id) orderWin.set(id, w);
  };
  archived.forEach((c, i) => link(c.sources, c.convertedOrder, wins[i]));
  link(lead.sources, lead.convertedOrder, live);

  const at = (t: number) => wins.reduce((best, w) => (w.start <= t && w.start >= best.start ? w : best), wins[0]);
  for (const a of lead.activities ?? []) {
    const t = ts(a.at);
    at(t).events.push({ at: t, kind: 'activity', title: [ACTIVITY[a.type] ?? statusLabel(a.type), nameOf(a.rep) ?? nameOf(a.by)].filter(Boolean).join(' · '), detail: a.notes || undefined });
  }
  for (const o of orders) {
    const t = ts(o.createdAt);
    (orderWin.get(o._id) ?? at(t)).events.push({
      at: t, kind: 'order', title: `Order ${o.orderNumber ?? o._id.slice(-8)} · ${rupees(o.totalAmount)}`,
      detail: [statusLabel(o.status), o.paymentStatus ? `payment ${statusLabel(o.paymentStatus).toLowerCase()}` : ''].filter(Boolean).join(' · '),
    });
  }
  return wins.reverse().map(({ start: _s, ...w }) => ({ ...w, events: w.events.sort((a, b) => b.at - a.at) }));
}

/** The contacts already logged with these words (lib/sendOnce looks for a new one). */
export const contactIds = (lead: SiteLead, type: ContactType, same: (s: string | undefined) => boolean): string[] =>
  (lead.activities ?? []).filter((a) => a.type === type && same(a.notes)).map((a) => a._id ?? a.at);
