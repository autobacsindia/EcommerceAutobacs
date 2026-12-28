/**
 * Every notification the server sends opens a real screen. The list is shared
 * with Back-end/server/tests/notificationDestinations.test.js, which fails when
 * the server gains a kind that is not in it.
 */
import fs from 'fs';
import path from 'path';
import destinations from './fixtures/notificationDestinations.json';
import { accessFor } from '../src/lib/roles';
import { unreadLabel } from '../src/push/keys';
import { FALLBACK, routeFor } from '../src/push/routes';

const ID = '65a1b2c3d4e5f6a7b8c9d0e1';
const staff = (team: string, extra = {}) => accessFor({ role: 'staff', staff: { team, isHead: false, ...extra } as never });
const everyone = [
  accessFor({ role: 'admin', staff: null } as never),
  ...['sales', 'accounts', 'procurement', 'operations', 'marketing', 'developer', 'hr'].map((t) => staff(t, { isHead: true, canSell: t === 'sales' })),
];

/** Is there a file under app/ for this path? */
function screenExists(route: string): boolean {
  const app = path.join(__dirname, '..', 'app');
  const parts = route.slice(1).split('/');
  const dynamic = /^([a-f\d]{24}|\d+)$/i;
  const names = parts.map((p) => (dynamic.test(p) ? null : p));
  const walk = (dir: string, i: number): boolean => fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
    if (e.isDirectory() && /^\(.*\)$/.test(e.name)) return walk(path.join(dir, e.name), i);
    const name = e.name.replace(/\.tsx?$/, '');
    const fits = names[i] === null ? /^\[.+\]$/.test(name) : name === names[i];
    if (!fits) return false;
    if (e.isDirectory()) return i === names.length - 1 ? fs.existsSync(path.join(dir, e.name, 'index.tsx')) : walk(path.join(dir, e.name), i + 1);
    return i === names.length - 1;
  });
  return walk(app, 0);
}

const all = [...Object.entries(destinations.kinds), ...Object.entries(destinations.subjects)] as [string, string | null][];

test.each(all)('%s opens %s', (_name, to) => {
  if (to === null) {
    // No screen of its own: the centre shows it in full (NoticeSheet).
    expect(routeFor('/', everyone[0])).toBe(FALLBACK);
    return;
  }
  const route = to.replace('ID', ID);
  expect(everyone.some((a) => routeFor(route, a) === route)).toBe(true);
  expect(screenExists(route)).toBe(true);
});

test('a record this person may not open goes to My delays, never to a blocked screen', () => {
  const hr = staff('hr');
  for (const p of [`/quotations/${ID}`, `/enquiry/${ID}`, `/return/${ID}`, '/bank-transfers', '/extra-charges']) expect(routeFor(p, hr)).toBe('/delays');
  expect(routeFor(`/calendar/event/${ID}`, hr)).toBe(FALLBACK);
  expect(routeFor('/calls', hr)).toBe(FALLBACK);
  expect(routeFor(`/problems/${ID}/x`, hr)).toBe(FALLBACK);
});

test('the server stops counting unread at 100, so 100 reads "99+"', () => {
  expect(unreadLabel(7)).toBe('7');
  expect(unreadLabel(99)).toBe('99');
  expect(unreadLabel(100)).toBe('99+');
});
