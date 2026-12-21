/**
 * Leads on the calendar. A lead's follow-up lives on the lead (Lead / MetaLead
 * nextFollowUpAt), so opening, planning and moving one goes through the lead sheets'
 * own services: their permissions, office hours, reasons and history all apply.
 */
import { getTeamLead, listTeamLeads, rescheduleLead, canViewLeads } from '../teamLeadService.js';
import { getMetaLead, listMetaLeads, canViewMetaLeads } from '../metaLeadService.js';
import { rescheduleMetaLead } from '../metaLeadFollowUpService.js';
import { assertCalendar, fail, idOf, seesTeamRecords } from './access.js';
import { startsAt, timeIST, todayIST } from './when.js';

const ID = /^[a-f\d]{24}$/i;
const HISTORY_SHOWN = 5;
const SEARCH_SHOWN = 8;

/** Both sheets' rows → one shape for the pop-up. */
function shapeLead(kind, l, actor) {
  const holder = l.followingUp ? { id: l.followingUp.userId ?? null, name: l.followingUp.name, mine: l.followingUp.mine } : null;
  const next = l.nextFollowUp;
  const products = (l.detail?.items || []).map((i) => i.name).filter(Boolean).join(', ');
  return {
    key: `${kind}:${l.id}`, kind, id: l.id,
    title: [l.name || 'Customer', kind === 'meta' ? l.product : ''].filter(Boolean).join(' · '),
    category: l.followUpStatus ? 'follow_up' : 'lead',
    day: next ? todayIST(new Date(next.at)) : null,
    time: next ? timeIST(next.at) : null,
    late: !!next?.overdue,
    customer: { name: l.name || 'Customer', phone: (kind === 'meta' ? l.phone : l.contact?.phone) || '' },
    about: (kind === 'meta' ? l.product : products) || '',
    from: kind === 'meta' ? `Meta ad · ${l.tab}` : 'Website lead',
    holder,
    followUpStatus: l.followUpStatus,
    lateReasonNeeded: !!next?.lateReasonNeeded,
    history: (l.history || []).slice(0, HISTORY_SHOWN).map((h) => ({ at: h.at, who: h.who, label: h.label, notes: h.notes || '' })),
    can: { work: !!holder && (holder.mine || seesTeamRecords(actor)) },
  };
}

export async function getLeadItem(actor, kind, id) {
  if (!['lead', 'meta'].includes(kind) || !ID.test(String(id))) throw fail('Lead not found.', 404);
  if (assertCalendar(actor) === 'marketing') throw fail('Leads are not on the Marketing calendar.', 403);
  const { lead } = kind === 'meta' ? await getMetaLead(actor, id) : await getTeamLead(actor, id);
  return shapeLead(kind, lead, actor);
}

/** GET /customers?q= — leads to pick in the form, from the sheets this person can open. */
export async function searchLeads(actor, q) {
  assertCalendar(actor);
  const term = String(q ?? '').trim().slice(0, 60);
  if (term.length < 2) return [];
  const [site, meta] = await Promise.all([
    canViewLeads(actor) ? listTeamLeads(actor, { view: 'all', status: 'open', q: term }) : { leads: [] },
    canViewMetaLeads(actor) ? listMetaLeads(actor, { view: 'all', q: term }) : { leads: [] },
  ]);
  const rows = [...site.leads.map((l) => ['lead', l]), ...meta.leads.map((l) => ['meta', l])];
  // The ones they hold first: those are the ones they can plan.
  return rows.sort((a, b) => Number(!!b[1].followingUp?.mine) - Number(!!a[1].followingUp?.mine)).slice(0, SEARCH_SHOWN).map(([kind, l]) => {
    const s = shapeLead(kind, l, actor);
    return { kind, id: s.id, name: s.customer.name, about: s.about, from: s.from, holder: s.holder, canPlan: s.can.work };
  });
}

const REFUSED = {
  closed: 'This lead is closed.',
  not_following: 'Nobody is following up on this lead yet. Take it on the Leads page first.',
  changed: 'Someone changed this lead just now. Check it and try again.',
};

/** Put the lead's next follow-up on this day. Doing it twice changes nothing. */
export async function planLead(actor, { lead, day, startTime, title, assigneeIds }) {
  const item = await getLeadItem(actor, lead?.kind, lead?.id);
  if (!item.holder) throw fail(REFUSED.not_following, 409);
  if (Array.isArray(assigneeIds) && item.holder.id && !assigneeIds.map(String).includes(idOf(item.holder.id))) {
    throw fail(`${item.holder.name} is following up on this lead, so it goes on their calendar.`);
  }
  const wanted = startsAt({ day, startTime });
  const input = { nextAt: wanted.toISOString(), reason: `Calendar: ${title}` };
  const { outcome } = item.kind === 'meta' ? await rescheduleMetaLead(actor, item.id, input) : await rescheduleLead(actor, item.id, input);
  if (REFUSED[outcome]) throw fail(REFUSED[outcome], 409);
  const saved = await getLeadItem(actor, item.kind, item.id);
  return { outcome: 'planned', event: saved, movedToOfficeHours: saved.day !== day || saved.time !== timeIST(wanted) };
}
