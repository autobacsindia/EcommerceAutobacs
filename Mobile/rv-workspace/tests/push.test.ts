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
  test('hot soup: staff yes, admin never (the admin does not hold soup)', () => {
    expect(routeFor('/hot-soup', ops)).toBe('/hot-soup');
    expect(routeFor('/hot-soup', accessFor({ role: 'admin', staff: null } as never))).toBe(FALLBACK);
  });
  test('junk, unknown or hostile paths go to the notification centre', () => {
    for (const p of [undefined, null, 42, '', '/', '/tasks/../../x', 'https://evil.test', `/tasks/${ID}?x=1`, '/settings', '/orders/']) {
      expect(routeFor(p, ops)).toBe(FALLBACK);
    }
  });
});
