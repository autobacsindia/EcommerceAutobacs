import { createDailyApi, createMockDailyApi, queryString, type Celebration } from '../src/api/daily';
import { callLink, celebrationLine, dayMonth, normalizePhone, postedAgo, whatsappLink } from '../src/daily/format';
import { pushTarget } from '../src/push/routes';

const cel = (x: Partial<Celebration>): Celebration => ({
  id: 'e1', name: 'Asha', team: 'sales', teamLabel: 'GTM', designation: '', photoUrl: '', kind: 'birthday', date: '2026-12-03', isToday: false, ...x,
});

describe('phone links', () => {
  test('Indian mobile numbers become 91XXXXXXXXXX', () => {
    expect(normalizePhone('98765 43210')).toBe('919876543210');
    expect(normalizePhone('+91-98765-43210')).toBe('919876543210');
    expect(normalizePhone('098765 43210')).toBe('919876543210');
    expect(callLink('9876543210')).toBe('tel:+919876543210');
    expect(whatsappLink('9876543210')).toBe('https://wa.me/919876543210');
  });
  test('empty or junk numbers give no link (no call button)', () => {
    for (const bad of ['', '123', 'abc', '12345']) {
      expect(normalizePhone(bad)).toBeNull();
      expect(callLink(bad)).toBeNull();
      expect(whatsappLink(bad)).toBeNull();
    }
  });
});

describe('celebration text', () => {
  test('day and month only — never a year', () => {
    expect(dayMonth('2026-12-03')).toBe('Thu 3 Dec');
    expect(celebrationLine(cel({}))).toBe('Birthday · Thu 3 Dec');
    expect(celebrationLine(cel({ isToday: true }))).toBe('Birthday today');
    expect(celebrationLine(cel({ kind: 'anniversary', years: 1, isToday: true }))).toBe('1 year at Autobacs today');
    expect(celebrationLine(cel({ kind: 'anniversary', years: 4 }))).toBe('4 years at Autobacs · Thu 3 Dec');
    expect(celebrationLine(cel({}))).not.toMatch(/\d{4}/);
  });
  test('posted-ago labels', () => {
    const now = Date.parse('2026-11-29T10:00:00Z');
    expect(postedAgo('2026-11-29T09:59:40Z', now)).toBe('just now');
    expect(postedAgo('2026-11-29T09:30:00Z', now)).toBe('30 min ago');
    expect(postedAgo('2026-11-29T05:00:00Z', now)).toBe('5 h ago');
    expect(postedAgo('2026-11-27T10:00:00Z', now)).toBe('2 days ago');
    expect(postedAgo('2026-11-01T10:00:00Z', now)).toBe('1 Nov');
    expect(postedAgo('junk', now)).toBe('');
  });
});

describe('push taps', () => {
  test('a notice push opens the Notices screen; unknown paths open nothing', () => {
    expect(pushTarget({ path: '/announcements' })).toBe('/announcements');
    expect(pushTarget({ path: '/directory?x=1' })).toBeNull();
  });
});

describe('real API paths', () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const http = {
    get: async (path: string) => { calls.push({ method: 'GET', path }); return {} as never; },
    post: async (path: string, body?: unknown) => { calls.push({ method: 'POST', path, body }); return {} as never; },
    put: async (path: string, body?: unknown) => { calls.push({ method: 'PUT', path, body }); return { optOut: true } as never; },
    del: async (path: string) => { calls.push({ method: 'DELETE', path }); return {} as never; },
  };
  const api = createDailyApi(http as never);
  beforeEach(() => { calls.length = 0; });

  test('feed, read tick, attachment, directory and opt-out hit the right routes', async () => {
    await api.notices(null);
    await api.notices('abc/+=');
    await api.markNoticeRead('N1');
    await api.noticeAttachmentUrl('N1');
    await api.directory({ q: ' asha ', team: '', cursor: null });
    expect(await api.setCelebrationsOptOut(true)).toBe(true);
    expect(calls).toEqual([
      { method: 'GET', path: '/hr/me/announcements' },
      { method: 'GET', path: '/hr/me/announcements?cursor=abc%2F%2B%3D' },
      { method: 'POST', path: '/hr/me/announcements/N1/read', body: undefined },
      { method: 'GET', path: '/hr/me/announcements/N1/attachment' },
      { method: 'GET', path: '/hr/me/directory?q=asha' },
      { method: 'PUT', path: '/hr/me/celebrations', body: { optOut: true } },
    ]);
  });
  test('queryString drops empty values', () => {
    expect(queryString({ a: '', b: null, c: undefined, d: 'x y' })).toBe('?d=x%20y');
    expect(queryString({})).toBe('');
  });
});

describe('demo API', () => {
  test('reading a notice lowers the unread count once', async () => {
    const api = createMockDailyApi();
    const before = (await api.noticeSummary()).unread;
    await api.markNoticeRead('n1');
    await api.markNoticeRead('n1');
    expect((await api.noticeSummary()).unread).toBe(before - 1);
  });
  test('directory search and opt-out', async () => {
    const api = createMockDailyApi();
    expect((await api.directory({ q: 'accounts' })).items.map((p) => p.name)).toEqual(['Chitra Nair']);
    expect(await api.setCelebrationsOptOut(true)).toBe(true);
    expect((await api.celebrations()).optOut).toBe(true);
    const all = await api.directory({});
    expect(all.items.every((p) => !('phone' in p) && !('personalEmail' in p))).toBe(true);
  });
});
