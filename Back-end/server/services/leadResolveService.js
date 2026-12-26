/**
 * Resolve and reopen a lead (owner 2026-12-27): the team closes a lead it no longer
 * needs to contact, and can bring it back. One rule set for Website leads (Lead) and
 * Meta leads (MetaLead); the website and the RV Workspace app both call this.
 *
 *   who          the person following up, the GTM head, admin. Nobody has it → only the
 *                GTM head or admin (others press Follow up first)
 *   why          one of RESOLVE_REASONS; `other` needs a note
 *   closes       that one lead. Its lists, counts, reminders and calendar entry go; the
 *                record, its notes and its owner stay
 *   never        touches an order, a payment or a quotation; messages the customer; or
 *                counts toward the daily target (salesActivityService is not called)
 *   once         one compare-and-set write on "still open, still with that person", so a
 *                double tap or two people at once close it once, with one history line
 *   reopen       back to the same person with a follow-up the next working day at 11 am,
 *                or free when they no longer work in GTM. A sold lead cannot be reopened
 *
 * A closed Website lead also reopens by itself when the customer does something new
 * (leadSyncService); a new Meta form is a new lead.
 */
import * as Sentry from '@sentry/node';
import AppError from '../utils/AppError.js';
import leadRepository from '../repositories/leadRepository.js';
import metaLeadRepository from '../repositories/metaLeadRepository.js';
import salesQuotationRepository from '../repositories/salesQuotationRepository.js';
import userRepository from '../repositories/userRepository.js';
import leadSyncService from './leadSyncService.js';
import { canFollowUp, canReassign, canViewLeads, teamLeadRow } from './teamLeadService.js';
import { assertViewMetaLeads, canFollowUpMetaLeads, canManageMetaLeads, presentRow } from './metaLeadService.js';
import { requestMetaLeadSheetWrite } from './metaLeadSheetWriter.js';
import { readNextAt } from './metaLeadDeadlineService.js';
import { istMidnight } from './followUp/officeClock.js';
import { gtmRoleOf } from '../config/staff.js';
import {
  FOLLOW_UP_NOTE_MAX, OPEN_LEAD_STATUSES, RESOLVE_REASONS, RESOLVE_REASON_KEYS, isMetaLeadResolved,
} from '../config/leadConstants.js';
import { computeLeadScore } from '../utils/leadScore.js';
import { normalizePhone } from '../utils/identity.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const DAY_MS = 24 * 3_600_000;
/** "This customer has N other open leads" counts no further than this. */
const OTHERS_CAP = 20;
/** The reasons as the form shows them, and the longest note. */
export const resolveForm = () => ({
  reasons: RESOLVE_REASON_KEYS.map((key) => ({ key, label: RESOLVE_REASONS[key], needsNote: key === 'other' })),
  noteMax: FOLLOW_UP_NOTE_MAX,
});
const NOT_YOURS = 'Only the person following up, the GTM head or admin can do this.';

/** The form's reason and note, or a 400 the person can act on. */
export function readResolve(body = {}) {
  const reason = typeof body.reason === 'string' ? body.reason : '';
  if (!RESOLVE_REASON_KEYS.includes(reason)) throw fail('Pick why you are resolving this.', 400);
  if (body.note != null && typeof body.note !== 'string') throw fail('The note must be text.', 400);
  const note = String(body.note ?? '').trim();
  if (note.length > FOLLOW_UP_NOTE_MAX) throw fail(`Keep the note under ${FOLLOW_UP_NOTE_MAX} characters.`, 400);
  if (reason === 'other' && !note) throw fail('Type why when you pick "Other".', 400);
  return { reason, note };
}

const reasonText = ({ reason, note }) => (note ? `${RESOLVE_REASONS[reason]}: ${note}` : RESOLVE_REASONS[reason]);
const resolutionOf = (actor, { reason, note }, at) => ({ at, by: actor._id, byName: actor.name || '', reason, note });
/** The next working day at 11 am, India time. */
const nextMorning = (now) => readNextAt(new Date(istMidnight(now.getTime()) + DAY_MS + 11 * 3_600_000).toISOString(), now);

/** May this login still hold a lead? */
async function stillInGtm(userId) {
  const user = userId ? await userRepository.findChatPrincipal(userId) : null;
  return !!user && (user.role === 'admin' || (user.staff?.active === true && gtmRoleOf(user) !== null));
}

// ── The two kinds of lead ─────────────────────────────────────────────────────
// Each says how to read it and how to write it; the rules below are shared.

const website = {
  assertMay(actor) {
    if (!canViewLeads(actor)) throw fail('Only the GTM team can see leads.', 403);
    if (!canFollowUp(actor)) throw fail(NOT_YOURS, 403);
  },
  manages: canReassign,
  async load(id) {
    const d = await leadRepository.teamDetail(id, 1);
    return d && {
      doc: d, phone: d.phone, ownerUserId: idOf(d.assignedRep?.user), hasOwner: !!d.assignedRep,
      state: d.status === 'lost' ? 'resolved' : OPEN_LEAD_STATUSES.includes(d.status) ? 'open' : 'sold',
    };
  },
  present: (d, actor) => teamLeadRow(idOf(d._id), actor),
  async resolve(d, actor, form, at) {
    const saved = await leadRepository.resolveTeam(d._id, {
      ownerRepId: d.assignedRep?._id ?? null, openStatuses: OPEN_LEAD_STATUSES,
      resolution: resolutionOf(actor, form, at), lostReason: reasonText(form).slice(0, 500),
      entry: { type: 'resolve', by: actor._id, at, notes: reasonText(form), meta: { via: 'team', reason: form.reason, from: d.status } },
    });
    return saved && this.mirror(d._id);
  },
  async reopen(d, actor, keepsOwner, now) {
    const status = d.lastContactedAt ? 'contacted' : 'new';
    const nextAt = keepsOwner ? nextMorning(now) : null;
    const saved = await leadRepository.reopenTeam(d._id, {
      ownerRepId: d.assignedRep?._id ?? null,
      clearFollowUpStatus: d.followUpStatus === 'not_interested',
      set: {
        status, leadScore: computeLeadScore({ ...d, status }),
        nextFollowUpAt: nextAt, nextFollowUpSetAt: nextAt ? now : null,
        ...(!keepsOwner && { assignedRep: null, assignedTo: null, assignedAt: null }),
      },
      entry: { type: 'reopen', by: actor._id, at: now, notes: '', meta: { via: 'team', ...(nextAt && { nextAt }) } },
    });
    return saved && this.mirror(d._id);
  },
  /** The linked consultation follows. The lead is already saved: a failure here is reported, never undone. */
  async mirror(id) {
    try {
      await leadSyncService.mirrorStatus(id);
    } catch (err) {
      console.error('[leadResolve] consultation did not follow the lead:', err?.message);
      Sentry.captureException(err, { tags: { component: 'lead-resolve' } });
    }
    return true;
  },
};

const meta = {
  assertMay(actor) {
    assertViewMetaLeads(actor);
    if (!canFollowUpMetaLeads(actor)) throw fail(NOT_YOURS, 403);
  },
  manages: canManageMetaLeads,
  async load(id) {
    const d = await metaLeadRepository.findDetail(id);
    return d && {
      doc: d, phone: d.phoneKey || d.phone, ownerUserId: idOf(d.followingUpBy), hasOwner: !!d.followingUpBy,
      state: isMetaLeadResolved(d) ? 'resolved' : 'open',
    };
  },
  present: async (d, actor) => presentRow(await metaLeadRepository.findDetail(d._id), actor),
  async resolve(d, actor, form, at) {
    const saved = await metaLeadRepository.resolve(d._id, {
      ownerId: d.followingUpBy ?? null, resolution: resolutionOf(actor, form, at),
      entry: { type: 'resolve', at, by: actor._id, byName: actor.name ?? '', notes: reasonText(form) },
    });
    if (saved) requestMetaLeadSheetWrite();
    return !!saved;
  },
  async reopen(d, actor, keepsOwner, now) {
    const nextAt = keepsOwner ? nextMorning(now) : null;
    const saved = await metaLeadRepository.reopen(d._id, {
      ownerId: d.followingUpBy ?? null, nextAt, at: now,
      owner: keepsOwner ? { userId: d.followingUpBy, name: d.followingUpName, at: d.followingUpAt } : null,
      keepStatus: d.followUpStatus !== 'not_interested',
      entry: { type: 'reopen', at: now, by: actor._id, byName: actor.name ?? '', nextAt: nextAt ?? undefined },
    });
    if (saved) requestMetaLeadSheetWrite();
    return !!saved;
  },
};

const KINDS = { lead: website, meta };

async function open(kind, actor, id) {
  const k = KINDS[kind];
  k.assertMay(actor);
  const cur = await k.load(id);
  if (!cur) throw fail('Lead not found.', 404);
  return { k, cur, manages: k.manages(actor), mine: !!cur.ownerUserId && cur.ownerUserId === idOf(actor._id) };
}

/**
 * GET …/:id/resolve — what the Resolve form shows: the reasons, how many other open
 * leads this customer has, and the lead's open quotations (left as they are).
 */
export async function resolveInfo(kind, actor, id) {
  const { cur } = await open(kind, actor, id);
  const phone = normalizePhone(cur.phone);
  const [site, metas, quotes] = await Promise.all([
    phone ? leadRepository.countOpenForPhones([phone, `+91${phone}`, `91${phone}`], OPEN_LEAD_STATUSES, kind === 'lead' ? id : null, OTHERS_CAP) : 0,
    phone ? metaLeadRepository.findByPhoneKeys([phone]) : [],
    salesQuotationRepository.model.find({ 'lead.kind': kind, 'lead.id': cur.doc._id, status: 'open' }).select('number').sort({ _id: -1 }).limit(5).lean(),
  ]);
  const otherMeta = metas.filter((m) => !isMetaLeadResolved(m) && !(kind === 'meta' && idOf(m._id) === String(id))).length;
  return {
    ...resolveForm(),
    otherOpenLeads: Math.min(site + otherMeta, OTHERS_CAP),
    openQuotations: quotes.map((q) => q.number),
  };
}

/**
 * POST …/:id/resolve { reason, note? }
 * → { outcome: 'resolved' | 'already_resolved' | 'sold' | 'not_following' | 'changed', lead }
 */
export async function resolveLead(kind, actor, id, body) {
  const { k, cur, manages, mine } = await open(kind, actor, id);
  const answer = async (outcome) => ({ outcome, lead: await k.present(cur.doc, actor) });
  if (!manages && cur.hasOwner && !mine) throw fail(NOT_YOURS, 403);
  // Before the form is read: a retry of a tap that already landed is not an error.
  if (cur.state === 'resolved') return answer('already_resolved');
  if (cur.state === 'sold') return answer('sold');
  if (!manages && !cur.hasOwner) return answer('not_following');
  const done = await k.resolve(cur.doc, actor, readResolve(body), new Date());
  if (done) return answer('resolved');
  // Lost the race: closed by the other tap, or it moved to someone else.
  return answer((await k.load(id))?.state === 'resolved' ? 'already_resolved' : 'changed');
}

/** POST …/:id/reopen → { outcome: 'reopened' | 'already_open' | 'sold' | 'changed', lead } */
export async function reopenLead(kind, actor, id) {
  const { k, cur, manages, mine } = await open(kind, actor, id);
  const answer = async (outcome) => ({ outcome, lead: await k.present(cur.doc, actor) });
  if (!manages && !mine) throw fail(NOT_YOURS, 403);
  if (cur.state === 'open') return answer('already_open');
  if (cur.state === 'sold') return answer('sold');
  const done = await k.reopen(cur.doc, actor, await stillInGtm(cur.ownerUserId), new Date());
  if (done) return answer('reopened');
  return answer((await k.load(id))?.state === 'open' ? 'already_open' : 'changed');
}
