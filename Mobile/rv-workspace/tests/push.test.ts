import { FALLBACK, routeFor } from '../src/push/routes';
import { accessFor } from '../src/lib/roles';

const staff = (team: string, extra = {}) => accessFor({ role: 'staff', staff: { team, isHead: false, ...extra } as never });
const ID = '65a1b2c3d4e5f6a7b8c9d0e1';

describe('routeFor (tap → screen)', () => {
  const ops = staff('operations');
  test('task and job open exactly', () => {
    expect(routeFor(`/tasks/${ID}`, ops)).toBe(`/tasks/${ID}`);
    expect(routeFor(`/jobs/${ID}`, ops)).toBe(`/jobs/${ID}`);
  });
  test('an order opens for people with order lists, else My delays', () => {
    expect(routeFor(`/orders/${ID}`, ops)).toBe(`/orders/${ID}`);
    expect(routeFor(`/orders/${ID}`, staff('marketing'))).toBe('/delays');
  });
  test('the marketing head\'s out-of-stock alert opens the order, where Customer will wait / wants refund are (#D50E38AC)', () => {
    expect(routeFor(`/orders/${ID}`, staff('marketing', { isHead: true }))).toBe(`/orders/${ID}`);
  });
  test('hot soup: staff yes, admin never (the admin does not hold soup)', () => {
    expect(routeFor('/hot-soup', ops)).toBe('/hot-soup');
    expect(routeFor('/hot-soup', accessFor({ role: 'admin', staff: null } as never))).toBe(FALLBACK);
  });
  test('calendar: GTM, Marketing and the admin open it; other teams get the notification centre', () => {
    for (const a of [staff('sales'), staff('marketing'), accessFor({ role: 'admin', staff: null } as never)]) expect(routeFor('/calendar', a)).toBe('/calendar');
    for (const team of ['operations', 'accounts', 'procurement', 'hr']) expect(routeFor('/calendar', staff(team))).toBe(FALLBACK);
  });
  test('junk, unknown or hostile paths go to the notification centre', () => {
    for (const p of [undefined, null, 42, '', '/', '/tasks/../../x', 'https://evil.test', `/tasks/${ID}?x=1`, '/settings', '/orders/']) {
      expect(routeFor(p, ops)).toBe(FALLBACK);
    }
  });
});

import { createTapHandler } from '../src/push/tap';

describe('createTapHandler (tap → one screen)', () => {
  const setup = () => {
    const calls = { read: [] as string[], nav: [] as string[], refreshed: 0 };
    const onTap = createTapHandler({
      markRead: async (id) => { calls.read.push(id); },
      routeOf: (p) => routeFor(p, staff('operations')),
      navigate: (to) => { calls.nav.push(to); },
      refresh: () => { calls.refreshed += 1; },
    });
    return { calls, onTap };
  };

  test('opens the exact task and marks its line read', async () => {
    const { calls, onTap } = setup();
    expect(onTap({ identifier: 'a', data: { id: 'n1', path: `/tasks/${ID}` } })).toBe(true);
    await Promise.resolve();
    expect(calls.nav).toEqual([`/tasks/${ID}`]);
    expect(calls.read).toEqual(['n1']);
  });

  test('regression: the same tap reported twice (listener + cold start) opens ONE screen', () => {
    const { calls, onTap } = setup();
    onTap({ identifier: 'a', data: { id: 'n1', path: `/tasks/${ID}` } });
    expect(onTap({ identifier: 'a', data: { id: 'n1', path: `/tasks/${ID}` } })).toBe(false);
    expect(calls.nav).toHaveLength(1);
    expect(calls.read).toHaveLength(1);
  });

  test('no data / junk path still lands on the notification centre, no read call', () => {
    const { calls, onTap } = setup();
    onTap({ identifier: 'b', data: null });
    onTap({ identifier: 'c', data: { id: 42, path: 'https://evil.test' } });
    expect(calls.nav).toEqual([FALLBACK, FALLBACK]);
    expect(calls.read).toEqual([]);
  });

  test('a failed mark-read never blocks opening', async () => {
    const nav: string[] = [];
    const onTap = createTapHandler({ markRead: () => Promise.reject(new Error('offline')), routeOf: () => '/inbox', navigate: (t) => nav.push(t) });
    onTap({ identifier: 'x', data: { id: 'n1' } });
    await Promise.resolve();
    expect(nav).toEqual(['/inbox']);
  });
});

describe('GTM alerts open the right screen', () => {
  const gtm = staff('sales', { canSell: true });
  test('leads, the inbox, an Instagram chat and Roav Points', () => {
    for (const p of [`/leads/${ID}`, `/meta-leads/${ID}`, '/leads', '/sales-inbox', '/instagram-chat/9000001', '/roav-points']) expect(routeFor(p, gtm)).toBe(p);
    expect(routeFor('/meta-leads', gtm)).toBe('/leads');
  });
  test('other teams, and odd paths, go to the list of notifications', () => {
    for (const p of [`/leads/${ID}`, '/sales-inbox', '/instagram-chat/9000001', '/roav-points']) expect(routeFor(p, staff('operations'))).toBe(FALLBACK);
    for (const p of ['/instagram-chat/../x', '/instagram-chat/abc', '/roav-points/all']) expect(routeFor(p, gtm)).toBe(FALLBACK);
  });
});
