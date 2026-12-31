/**
 * Reads behind the hot-soup pages:
 *
 *   mySoup     what the caller holds right now (staff), with each late item's
 *              follow-up row so a reason can be saved from the list. An admin
 *              holds nothing: always empty for them.
 *   board      the heat board — admin: the oversight view of every team (who
 *              holds what, Unassigned first, the staff list to assign to);
 *              a team head: their own team only (any team asked for is
 *              ignored); anyone else: 403
 *   assign     an admin hands an item nobody valid holds to a staff member
 *              (audited on the row; the route also writes the audit log)
 *   trend      how many items went late per day over the last 7 / 30 days, from
 *              the append-only delay records (same access as the board)
 *
 * Server-side aggregates: the page gets counts, the top holders and ONE
 * keyset-paged slice of cards (hottest first), never the whole list.
 */
import AppError from '../../utils/AppError.js';
import { loadHotSoupConfig, summaryMinute, HEAT_LEVELS, SOUP_SOURCES } from '../../config/hotSoup.js';
import { FOLLOWUP_REASONS } from '../../config/followUp.js';
import followUpDelayRepository from '../../repositories/followUpDelayRepository.js';
import staffTaskRepository from '../../repositories/staffTaskRepository.js';
import { peopleOf, updateTask } from '../staffTaskService.js';
import { loadPeople, isActiveStaff, FALLBACK_SOURCES, ADMIN_TO_ACT_SOURCE } from '../followUp/people.js';
import { collectOpenItems, collectOpenItemsCached, attachRows, heldBy, resetSoupSnapshot } from './items.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const isAdmin = (u) => u?.role === 'admin';
const isHead = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff?.isHead === true && !!u.staff?.team;
export const PAGE_MAX = 100;
const HOLDERS_MAX = 200;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isAdminToAct = (i) => i.owner.source === ADMIN_TO_ACT_SOURCE;
/** The group an item's holder is shown under: a person, a whole team, "Admin to act", or Unassigned. */
export const holderId = (i) => {
  if (i.owner.id) return i.owner.id;
  if (i.owner.source === 'team') return `team:${i.owner.team}`;
  return isAdminToAct(i) ? 'admin_to_act' : 'unassigned';
};
// "Admin to act" is not Unassigned: it is known who acts (an admin), and no staff member could.
const isUnassigned = (i) => !i.owner.id && i.owner.source !== 'team' && !isAdminToAct(i);

const zero = () => ({ cool: 0, warm: 0, hot: 0, burning: 0 });

/** Which team a viewer may see: null = all (admin); their own (head); else refused. */
export function boardScope(viewer, askedTeam) {
  if (isAdmin(viewer)) return askedTeam || null;
  if (isHead(viewer)) return viewer.staff.team;
  throw fail('Only a team head or an admin can see the hot soup board.', 403);
}

const inTeam = (item, team) => !team || item.team === team || item.owner.team === team;

const encode = (i) => Buffer.from(`${i.pct}|${i.key}`).toString('base64url');
function decode(raw) {
  if (!raw) return null;
  const m = /^(-?\d{1,7})\|(.{1,200})$/.exec(Buffer.from(String(raw), 'base64url').toString());
  if (!m) throw fail('Invalid page cursor.');
  return { pct: Number(m[1]), key: m[2] };
}
/** Strictly after the cursor in (pct desc, key asc) order. */
const afterCursor = (c) => (i) => i.pct < c.pct || (i.pct === c.pct && i.key > c.key);

async function readItems({ now, env, deps }) {
  const cfg = loadHotSoupConfig(env);
  const people = await (deps.loadPeople || loadPeople)();
  // Injected sources/people (tests) bypass the snapshot; production views share it.
  const args = { now, cfg, people, sources: deps.sources, deps };
  const read = deps.sources || deps.loadPeople
    ? await collectOpenItems(args)
    : await collectOpenItemsCached(args, JSON.stringify(cfg));
  return { cfg, people, ...read };
}

const reasonList = () => Object.entries(FOLLOWUP_REASONS).map(([code, r]) => ({ code, label: r.label, control: r.control, noteRequired: !!r.noteRequired }));

export async function mySoup(viewer, { now = new Date(), env = process.env, deps = {} } = {}) {
  if (isAdmin(viewer)) {
    // Admins watch; they never hold soup (owner rule, 2026-12-03).
    const cfg = loadHotSoupConfig(env);
    return { items: [], counts: zero(), truncated: [], summaryAt: summaryMinute(cfg, now), reasons: reasonList() };
  }
  const { cfg, items, truncated } = await readItems({ now, env, deps });
  const mine = await attachRows(heldBy(items, viewer));
  const counts = zero();
  mine.forEach((i) => { counts[i.heat] += 1; });
  return { items: mine, counts, truncated, summaryAt: summaryMinute(cfg, now), reasons: reasonList() };
}

export async function board(viewer, query = {}, { now = new Date(), env = process.env, deps = {} } = {}) {
  const team = boardScope(viewer, query.team === 'admins' ? 'unassigned' : query.team);
  if (query.subject && !SOUP_SOURCES[query.subject]) throw fail('Unknown source.');
  if (query.heat && !HEAT_LEVELS.includes(query.heat)) throw fail('Unknown heat level.');
  const limit = Math.min(Math.max(1, Number(query.limit) || 50), PAGE_MAX);
  const cursor = decode(query.cursor);

  const { items, truncated, failed, people } = await readItems({ now, env, deps });
  const scoped = items.filter((i) => (team === 'unassigned' ? isUnassigned(i) : inTeam(i, team))
    && (!query.person || i.owner.id === String(query.person))
    && (query.holder !== 'unassigned' || isUnassigned(i)));

  // Counts per team and per source (before the source / heat filter, so the
  // filter chips always show what is there), per heat overall.
  const totals = zero();
  const byTeam = {};
  const bySource = {};
  for (const i of scoped) {
    const t = isUnassigned(i) ? 'unassigned' : (i.owner.team || i.team || 'unassigned');
    byTeam[t] = byTeam[t] || zero();
    byTeam[t][i.heat] += 1;
    bySource[i.subject] = bySource[i.subject] || zero();
    bySource[i.subject][i.heat] += 1;
    totals[i.heat] += 1;
  }

  const filtered = scoped.filter((i) => (!query.subject || i.subject === query.subject) && (!query.heat || i.heat === query.heat));

  // Who holds what: one group per person (or whole team, or Unassigned), most
  // burning first. Bounded by the number of staff (+ teams + 1).
  const holders = new Map();
  for (const i of filtered) {
    const id = holderId(i);
    if (!holders.has(id)) holders.set(id, { id, name: i.owner.name || 'Unassigned', team: i.owner.team || '', counts: zero(), total: 0, maxPct: 0, longestMin: 0, longestLateMin: 0, unexplained: 0 });
    const h = holders.get(id);
    h.counts[i.heat] += 1;
    h.total += 1;
    h.maxPct = Math.max(h.maxPct, i.pct);
    h.longestMin = Math.max(h.longestMin, i.heldMin);
    h.longestLateMin = Math.max(h.longestLateMin, i.lateMin || 0);
  }
  const hottestHolders = [...holders.values()]
    .sort((a, b) => b.counts.burning - a.counts.burning || b.counts.hot - a.counts.hot || b.maxPct - a.maxPct)
    .slice(0, HOLDERS_MAX);

  const rest = cursor ? filtered.filter(afterCursor(cursor)) : filtered;
  // Reasons for this page only (≤ PAGE_MAX keys on the unique index).
  const page = await (deps.attachRows || attachRows)(rest.slice(0, limit));
  return {
    scope: { team: team || null, admin: isAdmin(viewer) },
    unassigned: scoped.filter(isUnassigned).length,
    adminToAct: scoped.filter(isAdminToAct).length,
    totals,
    byTeam,
    bySource,
    hottestHolders,
    items: page,
    nextCursor: rest.length > limit ? encode(page[page.length - 1]) : null,
    truncated,
    failed,
    reasons: reasonList(),
    // Admin only: who an item can be assigned to (active staff — never an admin).
    ...(isAdmin(viewer) ? { assignable: people.staff.map((u) => ({ id: idOf(u._id), name: u.name || '', team: u.staff?.team || '' })) } : {}),
  };
}

/**
 * Admin: give an item nobody valid holds (Unassigned, a whole team, a head by
 * fallback, or an earlier assignment) to an active staff member. The step's
 * follow-up row is created if the sweep has not reached it yet; the assignment
 * and its history line are one write. Returns { item, row, from }.
 */
export async function assignSoup(viewer, { key, userId }, { now = new Date(), env = process.env, deps = {} } = {}) {
  if (!isAdmin(viewer)) throw fail('Only an admin can assign hot soup.', 403);
  const repo = deps.repo || followUpDelayRepository;
  const { items, people } = await readItems({ now, env, deps });
  const target = people.byId.get(String(userId));
  if (!isActiveStaff(target)) throw fail('Pick an active staff member. Admins never hold soup.');
  const item = items.find((i) => i.key === key);
  if (!item) throw fail('That item is no longer waiting.', 404);
  if (!FALLBACK_SOURCES.includes(item.owner.source) || !item.seed) {
    throw fail(`${item.owner.name} already holds this. Only unassigned or team-held items can be assigned.`, 409);
  }
  if (item.owner.id === idOf(target._id)) throw fail(`${target.name} already holds this.`, 409);

  if (item.subject === 'task') return giveTask(viewer, item, target, people, repo, now);

  const row = await repo.ensure(key, item.seed);
  if (!row?.open) throw fail('That item is no longer waiting.', 404);
  const person = { user: target._id, name: target.name || '', team: target.staff?.team || '' };
  const by = { by: viewer._id, byName: viewer.name || '', at: now };
  const frozen = row.ownerAtLate;
  const updated = await repo.assign(row._id, {
    assigned: { ...person, ...by },
    owner: { ...person, source: 'assigned' },
    historyEntry: { ...person, fromName: item.owner.name || 'Unassigned', ...by },
    // Late already: re-point the frozen owner only when it was nobody's or a fallback.
    reassignLate: !!row.lateAt && (!frozen?.user || FALLBACK_SOURCES.includes(frozen.source) || people.byId.get(idOf(frozen.user))?.role === 'admin'),
  });
  if (!updated) throw fail('That item is no longer waiting.', 404);
  resetSoupSnapshot(); // this replica shows it at once; others within a minute
  return { item: { ...item, owner: { id: idOf(target._id), name: person.name, team: person.team, source: 'assigned' } }, row: updated, from: item.owner };
}

/**
 * A task is handed over on the task itself, so whoever gets it can finish it:
 * noted on the soup alone, they would hold a task they may not touch. Anyone on it
 * who still works here stays; the record of who changed it is the task's history.
 */
async function giveTask(viewer, item, target, people, repo, now) {
  const row = await repo.ensure(item.key, item.seed);
  const t = await staffTaskRepository.findById(item.seed.ref);
  if (!row?.open || !t || t.bucket !== 'open') throw fail('That item is no longer waiting.', 404);
  const stay = peopleOf(t).map((p) => idOf(p.user)).filter((id) => isActiveStaff(people.byId.get(id)));
  await updateTask(viewer, t._id, { rev: t.rev, assigneeIds: [...new Set([...stay, idOf(target._id)])] });
  // The old holder's step is over; the new one starts with the new person.
  const closed = await repo.resolve(row._id, now, 'moved_on');
  resetSoupSnapshot();
  const owner = { id: idOf(target._id), name: target.name || '', team: target.staff?.team || '', source: 'holder' };
  return { item: { ...item, owner }, row: closed || row, from: item.owner };
}

/** Items that went late per IST day over the last `days`, per source. */
export async function trend(viewer, query = {}, { now = new Date() } = {}) {
  const team = boardScope(viewer, query.team);
  const days = Number(query.days) === 30 ? 30 : 7;
  const since = new Date(now.getTime() - days * 24 * 3600 * 1000);
  const rows = await followUpDelayRepository.lateTrend({ since, team });
  return { days, team: team || null, rows };
}
