/**
 * Reads behind the hot-soup pages:
 *
 *   mySoup     what the caller holds right now (everyone), with each late item's
 *              follow-up row so a reason can be saved from the list
 *   board      the heat board — admin: every team; a team head: their own team
 *              only (any team asked for is ignored); anyone else: 403
 *   trend      how many items went late per day over the last 7 / 30 days, from
 *              the append-only delay records (same access as the board)
 *
 * Server-side aggregates: the page gets counts, the top holders and ONE
 * keyset-paged slice of cards (hottest first), never the whole list.
 */
import AppError from '../../utils/AppError.js';
import { loadHotSoupConfig, HEAT_LEVELS, SOUP_SOURCES } from '../../config/hotSoup.js';
import { FOLLOWUP_REASONS } from '../../config/followUp.js';
import followUpDelayRepository from '../../repositories/followUpDelayRepository.js';
import { loadPeople } from '../followUp/people.js';
import { collectOpenItems, collectOpenItemsCached, attachRows, heldBy } from './items.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const isAdmin = (u) => u?.role === 'admin';
const isHead = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff?.isHead === true && !!u.staff?.team;
export const PAGE_MAX = 100;
const HOLDERS_MAX = 15;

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
  const args = { now, cfg, people, sources: deps.sources };
  const read = deps.sources || deps.loadPeople
    ? await collectOpenItems(args)
    : await collectOpenItemsCached(args, JSON.stringify(cfg));
  return { cfg, people, ...read };
}

const reasonList = () => Object.entries(FOLLOWUP_REASONS).map(([code, r]) => ({ code, label: r.label, control: r.control, noteRequired: !!r.noteRequired }));

export async function mySoup(viewer, { now = new Date(), env = process.env, deps = {} } = {}) {
  const { cfg, items, truncated } = await readItems({ now, env, deps });
  const mine = await attachRows(heldBy(items, viewer));
  const counts = zero();
  mine.forEach((i) => { counts[i.heat] += 1; });
  return { items: mine, counts, truncated, summaryAt: cfg.summaryAt, reasons: reasonList() };
}

export async function board(viewer, query = {}, { now = new Date(), env = process.env, deps = {} } = {}) {
  const team = boardScope(viewer, query.team);
  if (query.subject && !SOUP_SOURCES[query.subject]) throw fail('Unknown source.');
  if (query.heat && !HEAT_LEVELS.includes(query.heat)) throw fail('Unknown heat level.');
  const limit = Math.min(Math.max(1, Number(query.limit) || 50), PAGE_MAX);
  const cursor = decode(query.cursor);

  const { items, truncated, failed } = await readItems({ now, env, deps });
  const scoped = items.filter((i) => inTeam(i, team) && (!query.person || i.owner.id === String(query.person)));

  // Counts per team and per source (before the source / heat filter, so the
  // filter chips always show what is there), per heat overall.
  const totals = zero();
  const byTeam = {};
  const bySource = {};
  for (const i of scoped) {
    const t = i.owner.source === 'admins' ? 'admins' : (i.owner.team || i.team || 'admins');
    byTeam[t] = byTeam[t] || zero();
    byTeam[t][i.heat] += 1;
    bySource[i.subject] = bySource[i.subject] || zero();
    bySource[i.subject][i.heat] += 1;
    totals[i.heat] += 1;
  }

  const filtered = scoped.filter((i) => (!query.subject || i.subject === query.subject) && (!query.heat || i.heat === query.heat));

  // Hottest holders: most burning, then hot, then the single hottest item.
  const holders = new Map();
  for (const i of filtered) {
    const id = i.owner.source === 'admins' ? 'admins' : i.owner.id || 'admins';
    if (!holders.has(id)) holders.set(id, { id, name: i.owner.name || 'Admins', team: i.owner.team || '', counts: zero(), total: 0, maxPct: 0, longestMin: 0 });
    const h = holders.get(id);
    h.counts[i.heat] += 1;
    h.total += 1;
    h.maxPct = Math.max(h.maxPct, i.pct);
    h.longestMin = Math.max(h.longestMin, i.heldMin);
  }
  const hottestHolders = [...holders.values()]
    .sort((a, b) => b.counts.burning - a.counts.burning || b.counts.hot - a.counts.hot || b.maxPct - a.maxPct)
    .slice(0, HOLDERS_MAX);

  const rest = cursor ? filtered.filter(afterCursor(cursor)) : filtered;
  const page = rest.slice(0, limit);
  return {
    scope: { team: team || null, admin: isAdmin(viewer) },
    totals,
    byTeam,
    bySource,
    hottestHolders,
    items: page,
    nextCursor: rest.length > limit ? encode(page[page.length - 1]) : null,
    truncated,
    failed,
  };
}

/** Items that went late per IST day over the last `days`, per source. */
export async function trend(viewer, query = {}, { now = new Date() } = {}) {
  const team = boardScope(viewer, query.team);
  const days = Number(query.days) === 30 ? 30 : 7;
  const since = new Date(now.getTime() - days * 24 * 3600 * 1000);
  const rows = await followUpDelayRepository.lateTrend({ since, team });
  return { days, team: team || null, rows };
}
