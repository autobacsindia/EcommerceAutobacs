/**
 * The end-of-day hot-soup summary: half an hour before closing (HOTSOUP_SUMMARY_AT) on office
 * days, everyone holding anything gets ONE pop-up + push — "Your hot soup:
 * 3 items — 1 burning, 2 warm" — that opens their summary page, where each item
 * shows how hot it is, links to it, and (when late) takes a reason and the next
 * step straight from the list (services/followUp/records.js giveReason).
 *
 *   staff only   an admin never holds soup, so never gets this summary — admins
 *                watch on the overview and hear the late escalations instead.
 *                Unassigned items go to nobody (they wait at the top of the
 *                admin overview).
 *   once a day    one Inbox line per person per day, key `soup:<YYYY-MM-DD>`,
 *                 unique on { user, key }. The push goes only to people whose
 *                 line THIS run wrote, so a second run, a replica or a retry
 *                 sends nothing twice.
 *   office days   days off (Sunday) and holidays (STAFF_HOLIDAYS) are skipped.
 *   shadow        computes and returns who WOULD get what; writes and sends nothing.
 *   off           nothing.
 *
 * Never throws: a failure is logged and returned in `failed`.
 */
import * as Sentry from '@sentry/node';
import { loadHotSoupConfig, HEAT_LEVELS } from '../../config/hotSoup.js';
import staffTaskInboxRepository from '../../repositories/staffTaskInboxRepository.js';
import { istDayKey, istMidnight, isWorkday } from '../followUp/officeClock.js';
import { loadPeople } from '../followUp/people.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { collectOpenItems, holdersOf } from './items.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const summaryKey = (day) => `soup:${day}`;
export const summaryHref = (role) => (role === 'admin' ? '/admin/hot-soup' : '/team/hot-soup');

/** "1 burning · 2 warm" — hottest first, zeros left out. */
export function heatWords(counts) {
  return [...HEAT_LEVELS].reverse().filter((h) => counts[h]).map((h) => `${counts[h]} ${h}`).join(' · ');
}

/** Each holder's items: Map(userId → { user, items, counts }). */
export function groupByHolder(items, people) {
  const by = new Map();
  for (const item of items) {
    for (const u of holdersOf({ user: item.owner.id, source: item.owner.source, team: item.owner.team }, people)) {
      if (u.role !== 'staff') continue; // belt and braces: never an admin
      const id = idOf(u._id);
      if (!by.has(id)) by.set(id, { user: u, items: [], counts: { cool: 0, warm: 0, hot: 0, burning: 0 } });
      const g = by.get(id);
      g.items.push(item);
      g.counts[item.heat] += 1;
    }
  }
  return by;
}

export function summaryMessage(group) {
  const n = group.items.length;
  const words = heatWords(group.counts);
  const late = group.counts.hot + group.counts.burning;
  return {
    title: `Your hot soup: ${n} item${n === 1 ? '' : 's'}`,
    text: `${words}${late ? ` — give a reason for the ${late} late one${late === 1 ? '' : 's'} before you leave` : ''}`.slice(0, 200),
  };
}

export async function runSoupSummary({ now = new Date(), env = process.env, deps = {} } = {}) {
  const cfg = loadHotSoupConfig(env);
  const day = istDayKey(istMidnight(now.getTime()));
  const out = { mode: cfg.mode, day, skipped: null, people: 0, items: 0, written: 0, pushed: 0, already: 0, failed: 0, preview: [] };
  if (cfg.mode === 'off' || !cfg.summaryEnabled) { out.skipped = 'off'; return out; }
  if (!isWorkday(istMidnight(now.getTime()), cfg.office)) { out.skipped = 'day_off'; return out; }

  try {
    const people = await (deps.loadPeople || loadPeople)();
    const { items, truncated, failed } = await collectOpenItems({ now, cfg, people, sources: deps.sources });
    if (truncated.length) console.warn(`[HotSoup] summary: ${truncated.join(', ')} hit the scan cap`);
    out.failed += failed.length;
    const groups = groupByHolder(items, people);
    out.people = groups.size;
    out.items = items.length;

    for (const [userId, group] of groups) {
      const msg = summaryMessage(group);
      if (cfg.mode !== 'live') {
        out.preview.push({ user: userId, name: group.user.name || '', ...msg, counts: group.counts });
        continue;
      }
      try {
        const wrote = await staffTaskInboxRepository.insertOnce({
          user: group.user._id,
          key: summaryKey(day),
          kind: 'soup_summary',
          state: 'alert',
          href: summaryHref(group.user.role),
          title: msg.title,
          text: msg.text,
        });
        if (!wrote) { out.already += 1; continue; }
        out.written += 1;
        // RV Workspace phones: same key, so a second run sends nothing. Never throws.
        void (deps.notifyWorkspace || notifyWorkspace)([{ user: group.user._id, key: summaryKey(day), kind: 'soup_summary', title: msg.title, text: msg.text }]);
        out.pushed += await (deps.send || sendToUsers)(
          [{ userId, url: summaryHref(group.user.role) }],
          { title: msg.title, body: msg.text || 'Open your summary.', tag: `soup-${day}` },
        );
      } catch (err) {
        out.failed += 1;
        console.error(`[HotSoup] summary for ${userId} failed:`, err.message);
        Sentry.captureException(err);
      }
    }
  } catch (err) {
    out.failed += 1;
    console.error('[HotSoup] summary failed:', err.message);
    Sentry.captureException(err);
  }
  return out;
}
