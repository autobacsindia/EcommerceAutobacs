/**
 * Automatic lead hand-out (owner, 2026-12-19): every new Website lead and Meta lead
 * goes to the next salesperson in turn, instead of waiting for someone to press
 * "Take lead".
 *
 *   which leads      new ones only: arrived after hand-out started (LeadAutoAssignState)
 *                    and within the last few days; never-owned; Meta rows still on the
 *                    sheet; website leads still 'new' with a signal other than a dormant
 *                    sign-up or a WhatsApp-only chat
 *   when             office hours only. A lead from the night or a Sunday waits for
 *                    opening time, and then has the longer window to be touched
 *   to whom          services/leadAutoAssign/rotation.js — a website lead whose customer
 *                    already has a WhatsApp chat owner in GTM goes to that person
 *   how              the same compare-and-set as "Take lead", and only on a lead with no
 *                    `autoAssign` yet: two sweeps, two replicas or a sweep and a click
 *                    leave exactly one owner, and a lead is handed out once
 *
 * Runs from the every-minute cron (services/cronService.js), lock-guarded. Pulling
 * from the collections, rather than hooking every place a lead is created (the sheet
 * sync's bulk upserts, leadSyncService's many signals), means no write path can be
 * missed and nothing new runs inside those writes.
 */
import * as Sentry from '@sentry/node';
import metaLeadRepository from '../../repositories/metaLeadRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import salesRepRepository from '../../repositories/salesRepRepository.js';
import leadAutoAssignStateRepository from '../../repositories/leadAutoAssignStateRepository.js';
import { LEAD_AUTO_ASSIGN, NOT_AUTO_ASSIGNED_SOURCES } from '../../config/leadConstants.js';
import { addOfficeMinutes, isOfficeTime } from '../../utils/officeHours.js';
import { firstDeadline } from '../metaLeadDeadlineService.js';
import { chatOwner } from '../rexa/chatOwnerService.js';
import { currentPool, nextInTurn } from './rotation.js';

const HOUR_MS = 3_600_000;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const WHATSAPP = 'whatsapp_chat';

/**
 * Switch: on unless `LEAD_AUTO_ASSIGN=off` (the kill switch: a variable and a
 * restart stop hand-outs, moves and these alerts, with no deploy). Read per sweep.
 */
export const autoAssignOn = () => String(process.env.LEAD_AUTO_ASSIGN || 'on').trim().toLowerCase() !== 'off';

/** Pure: office minutes a lead gets to be touched — longer when it arrived outside office hours. */
export const touchWindowMin = (arrivedAt) => (isOfficeTime(new Date(arrivedAt))
  ? LEAD_AUTO_ASSIGN.touchMin
  : LEAD_AUTO_ASSIGN.overnightTouchMin);

/** Pure: the hand-out record for a lead given to `owner` at `now`. */
export const firstRound = (owner, arrivedAt, now) => ({
  at: now,
  dueAt: addOfficeMinutes(now, touchWindowMin(arrivedAt)),
  round: 1,
  tried: [owner._id],
  headAlertedAt: null,
  settledAt: null,
});

/** Leads from before this moment are never handed out. */
async function startOfWindow(now) {
  const since = await leadAutoAssignStateRepository.since(now);
  return new Date(Math.max(new Date(since).getTime(), now.getTime() - LEAD_AUTO_ASSIGN.lookbackHours * HOUR_MS));
}

async function giveMetaLead(lead, owner, now) {
  const autoAssign = firstRound(owner, lead.createdAt, now);
  const won = await metaLeadRepository.autoClaim(lead._id, {
    userId: owner._id, name: owner.name ?? '', at: now, nextAt: firstDeadline(now), autoAssign,
    entry: { type: 'claim', at: now, byName: 'Automatic', notes: `Given to ${owner.name || 'a salesperson'} automatically`, nextAt: firstDeadline(now) },
  });
  return won ? { source: 'meta', leadId: idOf(lead._id), owner, name: lead.name || '', tab: lead.tab || '', product: lead.product || '', dueAt: autoAssign.dueAt, arrivedAt: lead.createdAt } : null;
}

async function giveWebsiteLead(lead, owner, now) {
  const rep = await salesRepRepository.findOrCreateForUser(owner);
  const autoAssign = firstRound(owner, lead.cycleStartedAt, now);
  const won = await leadRepository.autoClaim(lead._id, {
    repId: rep._id, userId: owner._id, at: now, autoAssign, notes: `Given to ${rep.name || owner.name || 'a salesperson'} automatically`,
  });
  return won ? { source: 'website', leadId: idOf(lead._id), owner, name: lead.name || '', primarySource: lead.primarySource || '', dueAt: autoAssign.dueAt, arrivedAt: lead.cycleStartedAt } : null;
}

/** A website lead whose customer also wrote on WhatsApp goes to that chat's owner, if they are in GTM. */
async function chatOwnerFor(lead, team) {
  if (!lead.phone || !(lead.sources || []).some((s) => s?.type === WHATSAPP)) return null;
  const owner = await chatOwner(lead.phone).catch(() => null);
  return owner ? team.find((u) => idOf(u) === owner.userId) || null : null;
}

/**
 * One sweep: hand out every waiting new lead. Never throws. `ctx` = { team, pool }
 * when the caller already read who is available this minute.
 * @returns {{ assigned: object[], skipped: string|null }} the leads handed out (for alerts).
 */
export async function runAutoAssign(now = new Date(), ctx = null) {
  const out = { assigned: [], skipped: null };
  if (!autoAssignOn()) return { ...out, skipped: 'off' };
  if (!isOfficeTime(now)) return { ...out, skipped: 'closed' };
  try {
    const from = await startOfWindow(now);
    const { team, pool } = ctx || await currentPool(now);
    if (!pool.length) {
      console.warn('[LeadAutoAssign] nobody in GTM is available; new leads wait');
      return { ...out, skipped: 'nobody' };
    }
    const turn = () => nextInTurn(LEAD_AUTO_ASSIGN.counter, { pool, now });

    const metaLeads = await metaLeadRepository.findAutoAssignCandidates(from, LEAD_AUTO_ASSIGN.batch);
    for (const lead of metaLeads) {
      try {
        const done = await giveMetaLead(lead, await turn(), now);
        if (done) out.assigned.push(done);
      } catch (err) {
        console.error(`[LeadAutoAssign] Meta lead ${idOf(lead._id)} not handed out:`, err.message);
        Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'meta' } });
      }
    }

    const websiteLeads = await leadRepository.findAutoAssignCandidates(from, LEAD_AUTO_ASSIGN.batch, NOT_AUTO_ASSIGNED_SOURCES);
    for (const lead of websiteLeads) {
      try {
        const owner = (await chatOwnerFor(lead, team)) || (await turn());
        const done = await giveWebsiteLead(lead, owner, now);
        if (done) out.assigned.push(done);
      } catch (err) {
        console.error(`[LeadAutoAssign] Website lead ${idOf(lead._id)} not handed out:`, err.message);
        Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'website' } });
      }
    }
    if (out.assigned.length) console.log(`[LeadAutoAssign] handed out ${out.assigned.length} lead(s)`);
  } catch (err) {
    console.error('[LeadAutoAssign] sweep failed:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'sweep' } });
  }
  return out;
}
