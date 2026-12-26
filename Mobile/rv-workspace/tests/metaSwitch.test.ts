/** Feature switch "Meta leads" off: no menu entry, tab, row or link to one. On: nothing changes. */
import type { CalendarItem, CalendarMonth } from '../src/lib/calendar';
import { FOLLOW_UP_TABS, tabOf } from '../src/lib/followUps';
import { calendarMonthFor, followUpTabsFor, inboxRowsFor, inboxTabCountsFor, inboxTabsFor, leadPicksFor } from '../src/lib/metaSwitch';
import { INBOX_TABS, type InboxRow } from '../src/lib/salesInbox';

const row = (key: string, kind: InboxRow['kind'], also?: InboxRow['also']): InboxRow => ({
  key, kind, id: key, name: key, phone: null, preview: '', at: null, status: 'new', owner: null, waiting: false, followUp: null, also,
});

describe('switched on', () => {
  test('every list is the same object, untouched', () => {
    const rows = [row('a', 'meta')];
    expect(followUpTabsFor(true)).toBe(FOLLOW_UP_TABS);
    expect(inboxTabsFor(true, { instagram: 0 })).toEqual(INBOX_TABS);
    expect(inboxRowsFor(rows, true)).toBe(rows);
    expect(inboxTabCountsFor({ tabs: { all: 9, meta: 4 }, cap: 100, newDays: 7 }, true)).toEqual({ all: 9, meta: 4 });
  });
});

test('the Instagram tab shows only while the server counts Instagram, Meta switch on or off', () => {
  for (const metaOn of [true, false]) {
    const keys = (c?: Parameters<typeof inboxTabsFor>[1]) => inboxTabsFor(metaOn, c).map((t) => t.key);
    expect(keys()).not.toContain('instagram');
    expect(keys({ whatsapp: 2 })).not.toContain('instagram');
    expect(keys({ instagram: 0 })).toContain('instagram');
  }
  expect(inboxTabCountsFor({ tabs: { all: 9, meta: 4, whatsapp: 3, instagram: 2 }, cap: 100, newDays: 7 }, false).all).toBe(5);
});

describe('switched off', () => {
  test('Follow-ups: no Meta tab, no "From Meta ads"; a remembered Meta tab falls back', () => {
    const tabs = followUpTabsFor(false);
    expect(JSON.stringify(tabs.map((t) => [t.key, t.subs?.map((s) => s.key)]))).not.toContain('meta');
    expect(tabs.find((t) => t.key === 'projects')?.subs).toHaveLength(1);
    expect(tabOf('meta', tabs).key).toBe(tabs[0].key);
  });
  test('Sales inbox: no tab, no rows, no "also Meta ads"; All is added up again', () => {
    expect(inboxTabsFor(false).map((t) => t.key)).not.toContain('meta');
    expect(inboxRowsFor([row('a', 'meta'), row('b', 'whatsapp', ['meta', 'website']), row('c', 'call')], false).map((r) => [r.key, r.also]))
      .toEqual([['b', ['website']], ['c', undefined]]);
    expect(inboxTabCountsFor({ tabs: { all: 9, meta: 4, website: 2, whatsapp: 3, calls: 0, partners: 1 }, cap: 100, newDays: 7 }, false))
      .toEqual({ all: 5, website: 2, whatsapp: 3, calls: 0, partners: 1 });
    expect(inboxTabCountsFor({ tabs: { all: 100, meta: 100, website: 60, whatsapp: 60 }, cap: 100, newDays: 7 }, false).all).toBe(100);
    expect(inboxTabCountsFor(undefined, false)).toEqual({});
  });
  test('Calendar: no Meta items, and no notice about them', () => {
    const month = { items: [{ kind: 'meta' }, { kind: 'lead' }] as CalendarItem[], missing: ['meta', 'tasks'], capped: ['meta'] } as unknown as CalendarMonth;
    const m = calendarMonthFor(month, false);
    expect(m.items.map((i) => i.kind)).toEqual(['lead']);
    expect(m.missing).toEqual(['tasks']);
    expect(m.capped).toEqual([]);
    expect(leadPicksFor([{ kind: 'meta' }, { kind: 'lead' }], false)).toEqual([{ kind: 'lead' }]);
  });
});
