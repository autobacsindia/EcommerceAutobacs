/**
 * What is on everybody's plate right now: every open item of every source
 * (orders included), who holds it, for how long, and how hot it is. Read-only;
 * the 17:30 summary and the heat board both read this.
 *
 * Heat = office time used ÷ the item's time limit (config/hotSoup.js heatOf):
 * cool < 50% ≤ warm < 100% ≤ hot < 200% ≤ burning. An item late past its
 * deadline is hot; twice its time limit, burning.
 *
 * Who holds it: the owner the engine would record (services/followUp/people.js
 * resolveOwner). When that is a team's head or "Admins" (nobody named, or the
 * named person left), the soup sits with those people.
 *
 * Bounded: each source walks at most its cap (orders FOLLOWUP_MAX_ORDERS, others
 * HOTSOUP_MAX_PER_SOURCE), keyset-paged. A source that hit its cap says so in
 * `truncated` rather than silently dropping work.
 */
import * as Sentry from '@sentry/node';
import { heatOf, SOUP_SOURCES, SOUP_STAGE_LABELS } from '../../config/hotSoup.js';
import { STAGE, STAGE_LABELS } from '../../utils/teamWorkflow.js';
import followUpDelayRepository from '../../repositories/followUpDelayRepository.js';
import { officeMinutesBetween } from '../followUp/officeClock.js';
import { resolveOwner } from '../followUp/people.js';
import { orderSource } from '../followUp/orderSource.js';
import { orderHref } from '../followUp/channels.js';
import { SOUP_SOURCE_LIST } from './sources.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const OFFICE_DAY = 540;

export const ALL_SOURCES = Object.freeze([orderSource, ...SOUP_SOURCE_LIST]);

const stageLabel = (stage) => (stage === STAGE.SHIPPED ? 'In transit' : STAGE_LABELS[stage] || SOUP_STAGE_LABELS[stage] || stage);

/** Office time used, as a percent of the limit. Past a zero-length limit: 100% + a day per 100%. */
export function percentUsed(enteredAt, dueAt, now, office) {
  const limit = officeMinutesBetween(enteredAt, dueAt, office);
  const used = officeMinutesBetween(enteredAt, now, office);
  if (limit > 0) return Math.round((used / limit) * 100);
  if (now.getTime() < new Date(dueAt).getTime()) return 0;
  return 100 + Math.round((officeMinutesBetween(dueAt, now, office) / OFFICE_DAY) * 100);
}

/** The people an owner snapshot stands for. */
export function holdersOf(owner, people) {
  if (owner.source === 'admins' || !owner.user) return people.admins;
  const u = people.byId.get(idOf(owner.user));
  return u ? [u] : people.admins;
}

function view(step, doc, source, owner, now, cfg) {
  const fields = source.rowFields(step, doc);
  const isOrder = source.subject === 'order';
  const pct = percentUsed(step.enteredAt, step.dueAt, now, cfg.office);
  return {
    key: step.key,
    subject: source.subject,
    sourceLabel: SOUP_SOURCES[source.subject] || source.subject,
    stage: step.stage,
    stageLabel: stageLabel(step.stage),
    title: step.itemName || '',
    ref: (isOrder ? fields.orderNumber : fields.refLabel) || '',
    team: step.team,
    owner: { id: idOf(owner.user) || null, name: owner.name || (owner.source === 'admins' ? 'Admins' : ''), team: owner.team || '', source: owner.source },
    enteredAt: step.enteredAt,
    dueAt: step.dueAt,
    heldMin: officeMinutesBetween(step.enteredAt, now, cfg.office),
    pct,
    heat: heatOf(pct, cfg.heat),
    late: now.getTime() >= new Date(step.dueAt).getTime(),
    hrefAdmin: isOrder ? orderHref(doc._id, 'admin') : fields.hrefAdmin,
    hrefTeam: isOrder ? orderHref(doc._id, 'staff') : fields.hrefTeam,
  };
}

/**
 * Every open item, hottest first. `sources` / `subjects` narrow the walk.
 * @returns {Promise<{ items: object[], truncated: string[], failed: string[] }>}
 */
export async function collectOpenItems({ now = new Date(), cfg, people, sources = ALL_SOURCES, subjects = null } = {}) {
  const items = [];
  const truncated = [];
  const failed = [];
  for (const source of sources) {
    if (subjects && !subjects.includes(source.subject)) continue;
    const max = source.subject === 'order' ? cfg.maxOrders : cfg.maxPerSource;
    try {
      let after = null;
      let scanned = 0;
      while (scanned < max) {
        const limit = Math.min(cfg.pageSize, max - scanned);
        const page = await source.page({ after, limit, now, cfg });
        for (const doc of page) {
          for (const step of source.steps(doc, cfg, now)) {
            items.push(view(step, doc, source, resolveOwner(step, people), now, cfg));
          }
        }
        scanned += page.length;
        if (page.length < limit) break;
        after = source.cursor(page[page.length - 1]);
        if (scanned >= max) truncated.push(source.subject);
      }
    } catch (err) {
      failed.push(source.subject);
      console.error(`[HotSoup] reading ${source.subject} failed:`, err.message);
      Sentry.captureException(err);
    }
  }
  items.sort((a, b) => b.pct - a.pct || (a.key < b.key ? -1 : 1));
  return { items, truncated, failed };
}

/** Each item's follow-up row (id, reasons, pause), when the sweep has made one. */
export async function attachRows(items) {
  const rows = new Map((await followUpDelayRepository.findByKeys(items.map((i) => i.key))).map((r) => [r.key, r]));
  return items.map((i) => {
    const r = rows.get(i.key);
    const last = r?.reasons?.length ? r.reasons[r.reasons.length - 1] : null;
    return {
      ...i,
      delayId: r ? idOf(r._id) : null,
      pausedUntil: r?.pausedUntil || null,
      lastReason: last ? { code: last.code, note: last.note, nextAt: last.nextAt, at: last.at, by: last.byName } : null,
    };
  });
}

/** The items `user` holds: named on them (or fallen to them as head), or — for an admin — left with "Admins". */
export function heldBy(items, user) {
  const me = idOf(user._id);
  return items.filter((i) => i.owner.id === me || (i.owner.source === 'admins' && user.role === 'admin'));
}

/*
 * Page-view snapshot (optimization pass, measured): opening "My hot soup" or the
 * board walked every source — ~92 reads and ~1.3 s per view at 7,000 open items,
 * paid again on every refresh by every person. Within SNAPSHOT_MS the views share
 * one read; reasons / pauses are still read fresh per view (attachRows), so a
 * reason saved a second ago shows at once. What can lag by up to a minute is only
 * which items are open and their heat — the same granularity as the sweep.
 *
 * Single-flight: concurrent views during a cold read wait on the same promise.
 * Per process (each replica holds its own; no shared state to invalidate). The
 * 17:30 summary never uses it — it always reads fresh.
 */
const SNAPSHOT_MS = 60 * 1000;
let snapshot = null; // { key, at: ms, promise }

/** For tests (and anything that must see a write immediately). */
export function resetSoupSnapshot() { snapshot = null; }

/**
 * collectOpenItems through the snapshot. `key` must change whenever anything
 * that shapes the items does (config, sources). A snapshot taken at a `now`
 * more than SNAPSHOT_MS away from this one is not reused.
 */
export function collectOpenItemsCached(args, key) {
  const now = (args.now || new Date()).getTime();
  if (snapshot && snapshot.key === key && Math.abs(now - snapshot.at) < SNAPSHOT_MS) return snapshot.promise;
  const entry = { key, at: now, promise: null };
  entry.promise = collectOpenItems(args).catch((err) => {
    if (snapshot === entry) snapshot = null; // never cache a failure
    throw err;
  });
  snapshot = entry;
  return entry.promise;
}
