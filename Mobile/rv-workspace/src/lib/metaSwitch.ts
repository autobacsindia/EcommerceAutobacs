/**
 * Feature switch "Meta leads" off: nothing in the app shows or links to one.
 * Session (src/auth/session.tsx) already drops `access.metaLeads`, which hides the
 * menu entry, the Leads tab's Meta list and Sprocket/Help links. These are the
 * lists where Meta leads sit mixed with others. Pure: tests/metaSwitch.test.ts.
 */
import type { CalendarMonth } from './calendar';
import { FOLLOW_UP_TABS, type FollowUpTab } from './followUps';
import { INBOX_TABS, type InboxCounts, type InboxRow } from './salesInbox';

/** Follow-ups: no Meta tab, and no "From Meta ads" part under Project enquiries. */
export function followUpTabsFor(metaOn: boolean): readonly FollowUpTab[] {
  if (metaOn) return FOLLOW_UP_TABS;
  return FOLLOW_UP_TABS.filter((t) => t.key !== 'meta').map((t) => (t.subs ? { ...t, subs: t.subs.filter((s) => s.key !== 'meta') } : t));
}

/** Instagram shows only while the server reads Instagram messages: it then sends a count for it (RV web visibleTabs). */
export const inboxTabsFor = (metaOn: boolean, counts?: InboxCounts['tabs']) =>
  INBOX_TABS.filter((t) => (t.key !== 'meta' || metaOn) && (t.key !== 'instagram' || counts?.instagram !== undefined));

export function inboxRowsFor(rows: InboxRow[], metaOn: boolean): InboxRow[] {
  if (metaOn) return rows;
  return rows.filter((r) => r.kind !== 'meta').map((r) => (r.also?.includes('meta') ? { ...r, also: r.also.filter((k) => k !== 'meta') } : r));
}

/** The red numbers: "All" is added up again without the Meta forms, as the server adds it. */
export function inboxTabCountsFor(counts: InboxCounts | undefined, metaOn: boolean): InboxCounts['tabs'] {
  const tabs = counts?.tabs ?? {};
  if (metaOn || !counts) return tabs;
  const { meta: _meta, ...rest } = tabs;
  return { ...rest, all: Math.min((rest.website ?? 0) + (rest.whatsapp ?? 0) + (rest.instagram ?? 0) + (rest.calls ?? 0), counts.cap) };
}

export function calendarMonthFor(m: CalendarMonth, metaOn: boolean): CalendarMonth {
  if (metaOn) return m;
  const notMeta = (s: string) => s !== 'meta';
  return { ...m, items: m.items.filter((i) => i.kind !== 'meta'), missing: m.missing.filter(notMeta), capped: m.capped.filter(notMeta) };
}

export const leadPicksFor = <L extends { kind: string }>(picks: L[], metaOn: boolean): L[] => (metaOn ? picks : picks.filter((l) => l.kind !== 'meta'));
