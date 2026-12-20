/**
 * HR announcements in RV Team: the API calls the right routes, a push tap only
 * opens a real notice id, and the list helpers keep cached pages honest.
 * (Who sees which notice is decided on the server — tested there.)
 */
import { createHrApi } from '../src/api/hr';
import type { Http } from '../src/api/http';
import type { Announcement, AnnouncementPage } from '../src/api/types';
import { flattenPages, isPdf, markSeenInPages, postedLabel } from '../src/announcements/pages';
import { pushTarget } from '../src/push/routes';
import { notificationLook } from '../src/notifications/inbox';

function make(reply: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const rec = (method: string) => async (path: string, body?: unknown) => {
    calls.push({ method, path, body });
    return reply;
  };
  const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), del: rec('DELETE') } as unknown as Http;
  const api = createHrApi({ http, isWeb: false, readFile: async () => new Uint8Array([1]), downloadPdf: async () => '', baseUrl: 'https://x/api/v1' });
  return { api, calls };
}

const A = (id: string, x: Partial<Announcement> = {}): Announcement => ({
  id, title: `T${id}`, body: 'b', pinned: false, publishedAt: '2026-12-20T05:00:00.000Z', editedAt: null, attachment: null, seen: false, ...x,
});
const page = (items: Announcement[], nextCursor: string | null = null, unread = 0): AnnouncementPage => ({ items, nextCursor, unread });

describe('API routes', () => {
  test('list is bounded and passes the cursor through encoded', async () => {
    const { api, calls } = make(page([]));
    await api.announcements();
    await api.announcements('a+b/c');
    expect(calls.map((c) => c.path)).toEqual(['/hr/me/announcements?limit=20', '/hr/me/announcements?limit=20&cursor=a%2Bb%2Fc']);
  });
  test('open, mark seen, file link, unread count', async () => {
    const { api, calls } = make({ unread: 3, announcement: A('x') });
    expect((await api.announcement('a/b')).id).toBe('x');
    expect(await api.markAnnouncementSeen('n1')).toBe(3);
    await api.announcementFileUrl('n1');
    expect(await api.announcementsUnread()).toBe(3);
    expect(calls).toEqual([
      { method: 'GET', path: '/hr/me/announcements/a%2Fb', body: undefined },
      { method: 'POST', path: '/hr/me/announcements/n1/seen', body: {} },
      { method: 'GET', path: '/hr/me/announcements/n1/attachment', body: undefined },
      { method: 'GET', path: '/hr/me/announcements/unread-count', body: undefined },
    ]);
  });
});

describe('push tap', () => {
  const id = '0123456789abcdef01234567';
  test('an announcement push opens that notice; the list path is allowed', () => {
    expect(pushTarget({ path: `/announcements/${id}` })).toBe(`/announcements/${id}`);
    expect(pushTarget({ path: '/announcements' })).toBe('/announcements');
  });
  test('a crafted path never deep-links anywhere else', () => {
    expect(pushTarget({ path: '/announcements/../settings' })).toBeNull();
    expect(pushTarget({ path: `/announcements/${id}/x` })).toBeNull();
    expect(pushTarget({ path: '/announcements/not-an-id' })).toBeNull();
  });
  test('the bell shows a megaphone for announcements', () => {
    expect(notificationLook('announcement').icon).toBe('megaphone-outline');
  });
});

describe('list helpers', () => {
  test('marking seen updates every page and the unread count', () => {
    const pages = [page([A('1'), A('2')], 'c', 2), page([A('3')], null, 2)];
    const out = markSeenInPages(pages, '2', 1);
    expect(out[0].items.map((a) => a.seen)).toEqual([false, true]);
    expect(out[1].items[0].seen).toBe(false);
    expect(out.every((p) => p.unread === 1)).toBe(true);
    expect(pages[0].items[1].seen).toBe(false); // not mutated
  });
  test('flatten keeps server order and drops a repeat id', () => {
    expect(flattenPages([page([A('1'), A('2')]), page([A('2'), A('3')])]).map((a) => a.id)).toEqual(['1', '2', '3']);
  });
  test('posted label in India time', () => {
    const now = Date.parse('2026-12-20T12:00:00+05:30');
    expect(postedLabel('2026-12-20T10:42:00+05:30', now)).toMatch(/^Today, 10:42/i);
    expect(postedLabel('2026-12-19T23:30:00+05:30', now)).toBe('Yesterday');
    expect(postedLabel('2026-12-18T09:00:00+05:30', now)).toBe('18 Dec');
  });
  test('pdf vs photo', () => {
    expect(isPdf(A('1', { attachment: { fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1 } }))).toBe(true);
    expect(isPdf(A('1', { attachment: { fileName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 1 } }))).toBe(false);
    expect(isPdf(A('1'))).toBe(false);
  });
});
