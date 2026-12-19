/**
 * The 15-minute rule (owner, 2026-12-19): a handed-out lead nobody touched in time
 * goes to the next person in turn, once. Missed again, it stays with the second
 * person and the GTM head is told. A lead someone touched is never taken away.
 *
 *   touched   any history line written by a person since the hand-out (a follow-up,
 *             a new date, a release, a head moving it), a contact logged in the CRM,
 *             or a Call tap / WhatsApp message to that customer from the panel by
 *             the owner (services/salesActivityService.js)
 *   moved     the same compare-and-set as every other owner change, conditioned on
 *             "still untouched": a follow-up saved in the same instant wins
 *
 * Office hours only: the deadlines are in office time, so nothing comes due at night.
 */
import * as Sentry from '@sentry/node';
import metaLeadRepository from '../../repositories/metaLeadRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import salesRepRepository from '../../repositories/salesRepRepository.js';
import salesActivityRepository from '../../repositories/salesActivityRepository.js';
import { LEAD_AUTO_ASSIGN } from '../../config/leadConstants.js';
import { addOfficeMinutes } from '../../utils/officeHours.js';
import { formatIsoDateIST } from '../../utils/datetime.js';
import { customerKey } from '../salesActivityService.js';
import { nextInTurn } from './rotation.js';
import { touchWindowMin } from './assignService.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const nameOf = (team, id) => team.find((u) => idOf(u) === idOf(id))?.name || 'Someone';
const currentOwner = (a) => a?.tried?.[a.tried.length - 1] ?? null;

/** Did the owner call or message this customer from the panel since the hand-out? */
async function contactedFromPanel(ownerId, phone, since, now) {
  const customer = customerKey(phone);
  if (!ownerId || !customer) return false;
  const days = [...new Set([formatIsoDateIST(since), formatIsoDateIST(now)])];
  return salesActivityRepository.contactedSince(days, ownerId, customer, since);
}

/**
 * What to do with one due lead, as the repository calls for it. Shared by both lead
 * kinds; `ops` is the kind's compare-and-set trio. → { kind: 'moved'|'missed'|'settled'|'kept', to? }
 */
async function decide(lead, { ops, pool, now }) {
  const a = lead.autoAssign;
  const seenAt = a.at;
  const ownerId = currentOwner(a);
  if (await contactedFromPanel(ownerId, lead.phone, seenAt, now)) {
    await ops.settle(seenAt);
    return { kind: 'settled' };
  }
  const to = a.round < LEAD_AUTO_ASSIGN.maxRounds
    ? await nextInTurn(LEAD_AUTO_ASSIGN.counter, { pool, exclude: a.tried || [], now })
    : null;
  if (to) {
    const moved = await ops.move(to, addOfficeMinutes(now, touchWindowMin(lead.arrivedAt)));
    if (moved) return { kind: 'moved', to, dueAt: moved.autoAssign?.dueAt ?? null };
  } else if (await ops.missed()) {
    return { kind: 'missed' };
  }
  // The compare-and-set lost: someone touched, moved or closed it in the meantime.
  await ops.settle(seenAt);
  return { kind: 'settled' };
}

function metaOps(lead, team, now) {
  const seenAt = lead.autoAssign.at;
  const fromUserId = lead.followingUpBy;
  return {
    move: (to, dueAt) => metaLeadRepository.autoMove(lead._id, {
      fromUserId, seenAt, to, dueAt, at: now,
      entry: {
        type: 'reassign', at: now, byName: 'Automatic',
        notes: `Not touched in time: moved from ${lead.followingUpName || nameOf(team, fromUserId)} to ${to.name || 'the next person'}`,
      },
    }),
    missed: () => metaLeadRepository.autoMissed(lead._id, { ownerId: fromUserId, seenAt, at: now }),
    settle: () => metaLeadRepository.autoSettle(lead._id, { seenAt, at: now }),
  };
}

function websiteOps(lead, team, now) {
  const seenAt = lead.autoAssign.at;
  const fromRepId = lead.assignedRep;
  return {
    move: async (to, dueAt) => {
      const rep = await salesRepRepository.findOrCreateForUser(to);
      return leadRepository.autoMove(lead._id, {
        fromRepId, seenAt, toRepId: rep._id, toUserId: to._id, dueAt, at: now,
        notes: `Not touched in time: moved from ${nameOf(team, currentOwner(lead.autoAssign))} to ${rep.name || to.name}`,
      });
    },
    missed: () => leadRepository.autoMissed(lead._id, { fromRepId, seenAt, at: now }),
    settle: () => leadRepository.autoSettle(lead._id, { seenAt, at: now }),
  };
}

/**
 * One sweep over the leads whose time ran out. Never throws.
 * @returns {{ moved: object[], missed: object[], settled: number }} — for the alerts.
 */
export async function runReassign(now, { team, pool }) {
  const out = { moved: [], missed: [], settled: 0 };
  const recentFrom = new Date(now.getTime() - LEAD_AUTO_ASSIGN.dueLookbackDays * 86_400_000);
  const kinds = [
    { source: 'meta', find: () => metaLeadRepository.findAutoAssignDue(now, LEAD_AUTO_ASSIGN.batch, recentFrom), ops: metaOps, arrivedAt: (l) => l.createdAt },
    { source: 'website', find: () => leadRepository.findAutoAssignDue(now, LEAD_AUTO_ASSIGN.batch, recentFrom), ops: websiteOps, arrivedAt: (l) => l.cycleStartedAt },
  ];
  for (const kind of kinds) {
    let due = [];
    try {
      due = await kind.find();
    } catch (err) {
      console.error(`[LeadAutoAssign] could not read due ${kind.source} leads:`, err.message);
      Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: `due-${kind.source}` } });
      continue;
    }
    for (const lead of due) {
      try {
        const from = currentOwner(lead.autoAssign);
        const result = await decide({ ...lead, arrivedAt: kind.arrivedAt(lead) }, { ops: kind.ops(lead, team, now), pool, now });
        const row = { source: kind.source, leadId: idOf(lead._id), from, fromName: nameOf(team, from), name: lead.name || '', tab: lead.tab || '', product: lead.product || '', primarySource: lead.primarySource || '' };
        if (result.kind === 'moved') out.moved.push({ ...row, owner: result.to, dueAt: result.dueAt });
        else if (result.kind === 'missed') out.missed.push(row);
        else out.settled += 1;
      } catch (err) {
        console.error(`[LeadAutoAssign] ${kind.source} lead ${idOf(lead._id)} not moved:`, err.message);
        Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: `move-${kind.source}` } });
      }
    }
  }
  if (out.moved.length || out.missed.length) {
    console.log(`[LeadAutoAssign] moved ${out.moved.length}, last round missed ${out.missed.length}, settled ${out.settled}`);
  }
  return out;
}
