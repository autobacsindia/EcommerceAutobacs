/**
 * The bell: badge text, optimistic mark-read, day sections, the API routes it
 * calls, and that a tapped push / list row only ever opens an allowed screen.
 */
import { createHrApi } from '../src/api/hr';
import type { Http } from '../src/api/http';
import type { AppNotification, NotificationPage } from '../src/api/types';
import { badgeLabel, markPagesRead, notificationLook, sectionsByDay, timeAgo, unreadAmong } from '../src/notifications/inbox';
import { pushNotificationId, pushTarget } from '../src/push/routes';

const n = (id: string, createdAt: string, read = false, x: Partial<AppNotification> = {}): AppNotification => ({
  id, type: 'payslip_ready', title: `T${id}`, body: 'b', path: '/payslips', createdAt, read, ...x,
});

describe('badgeLabel', () => {
  test('hidden for 0, empty or junk; 99+ past 99', () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(undefined)).toBeNull();
    expect(badgeLabel(-3)).toBeNull();
    expect(badgeLabel(Number.NaN)).toBeNull();
    expect(badgeLabel(1)).toBe('1');
    expect(badgeLabel(99)).toBe('99');
    expect(badgeLabel(100)).toBe('99+');
  });
});

describe('optimistic mark read', () => {
  const pages: NotificationPage[] = [
    { items: [n('a', '2026-12-04T05:00:00Z'), n('b', '2026-12-04T04:00:00Z', true)], nextCursor: 'c', unread: 2 },
    { items: [n('c', '2026-12-01T04:00:00Z')], nextCursor: null, unread: 2 },
  ];
  test('marks only the given ids, across pages, without mutating the input', () => {
    const out = markPagesRead(pages, ['c']);
    expect(out[1].items[0].read).toBe(true);
    expect(out[0].items[0].read).toBe(false);
    expect(pages[1].items[0].read).toBe(false);
  });
  test('null marks everything', () => {
    expect(markPagesRead(pages, null).flatMap((p) => p.items).every((x) => x.read)).toBe(true);
  });
  test('counts how many actually change (already-read rows do not lower the badge twice)', () => {
    expect(unreadAmong(pages, ['a', 'b'])).toBe(1);
    expect(unreadAmong(pages, null)).toBe(2);
    expect(unreadAmong(pages, ['zzz'])).toBe(0);
  });
});

describe('sections and times (IST)', () => {
  // 2026-12-04 10:00 IST
  const NOW = Date.parse('2026-12-04T04:30:00Z');
  test('Today / Yesterday / Earlier by the IST day, order kept', () => {
    const s = sectionsByDay(
      [
        n('1', '2026-12-04T00:00:00Z'), // 05:30 IST today
        n('2', '2026-12-03T20:00:00Z'), // 01:30 IST today (UTC says yesterday)
        n('3', '2026-12-03T10:00:00Z'), // yesterday
        n('4', '2026-11-20T10:00:00Z'),
      ],
      NOW,
    );
    expect(s.map((x) => [x.title, x.data.map((d) => d.id)])).toEqual([
      ['Today', ['1', '2']],
      ['Yesterday', ['3']],
      ['Earlier', ['4']],
    ]);
  });
  test('empty list → no sections', () => {
    expect(sectionsByDay([], NOW)).toEqual([]);
  });
  test('timeAgo', () => {
    expect(timeAgo('2026-12-04T04:29:40Z', NOW)).toBe('now');
    expect(timeAgo('2026-12-04T04:25:00Z', NOW)).toBe('5m');
    expect(timeAgo('2026-12-04T01:30:00Z', NOW)).toBe('3h');
    expect(timeAgo('2026-12-02T04:30:00Z', NOW)).toBe('2d');
    expect(timeAgo('bad', NOW)).toBe('');
    // a clock that runs slightly ahead never shows a negative time
    expect(timeAgo('2026-12-04T04:31:00Z', NOW)).toBe('now');
  });
  test('a refusal is shown in red whatever its type', () => {
    expect(notificationLook('leave_decided', 'Leave not approved').tone).toBe('bad');
    expect(notificationLook('leave_decided', 'Leave approved').tone).toBe('ok');
    expect(notificationLook('something_new').icon).toBe('notifications-outline');
  });
});

describe('tapping a row or a push', () => {
  const ID = '0123456789abcdef01234567';
  test('opens only allow-listed screens', () => {
    expect(pushTarget({ path: '/payslips' })).toBe('/payslips');
    expect(pushTarget({ path: '/face/check' })).toBeNull();
    expect(pushTarget({ path: 'https://evil.example' })).toBeNull();
  });
  test('reads the notification id only when it is a real id', () => {
    expect(pushNotificationId({ id: ID })).toBe(ID);
    expect(pushNotificationId({ id: 'x' })).toBeNull();
    expect(pushNotificationId({ id: 5 })).toBeNull();
    expect(pushNotificationId(null)).toBeNull();
  });
});

describe('notification API routes', () => {
  function make(reply: unknown) {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const rec = (method: string) => async (path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return reply;
    };
    const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), del: rec('DELETE') } as unknown as Http;
    return { api: createHrApi({ http, isWeb: false, readFile: async () => new Uint8Array([1, 2, 3]), downloadPdf: async () => '', baseUrl: 'https://x/api/v1' }), calls };
  }
  test('list is bounded and the cursor is URL-encoded', async () => {
    const { api, calls } = make({ items: [], nextCursor: null, unread: 0 });
    await api.notifications();
    await api.notifications('a+b/c=');
    expect(calls.map((c) => c.path)).toEqual(['/hr/me/notifications?limit=20', '/hr/me/notifications?limit=20&cursor=a%2Bb%2Fc%3D']);
  });
  test('unread count and mark read (some / all)', async () => {
    const { api, calls } = make({ unread: 3 });
    expect(await api.unreadCount()).toBe(3);
    expect(await api.markNotificationsRead(['x'])).toBe(3);
    await api.markNotificationsRead();
    expect(calls.slice(1)).toEqual([
      { method: 'POST', path: '/hr/me/notifications/read', body: { ids: ['x'] } },
      { method: 'POST', path: '/hr/me/notifications/read', body: {} },
    ]);
  });
});

describe('demo data (EXPO_PUBLIC_TEAM_MOCK)', () => {
  // Regression: the demo bell list was shadowed by the leave-inbox array and
  // returned leave requests (no title/read) instead of notifications.
  test('the demo list returns notifications, pages, and mark-all clears the count', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMockApi } = require('../src/api/mock') as typeof import('../src/api/mock');
    const api = createMockApi();
    const p1 = await api.notifications();
    expect(p1.items.length).toBeGreaterThan(0);
    expect(p1.items.every((x) => typeof x.title === 'string' && typeof x.read === 'boolean')).toBe(true);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await api.notifications(p1.nextCursor);
    expect(p2.nextCursor).toBeNull();
    expect(await api.markNotificationsRead()).toBe(0);
    expect(await api.unreadCount()).toBe(0);
  });
});
