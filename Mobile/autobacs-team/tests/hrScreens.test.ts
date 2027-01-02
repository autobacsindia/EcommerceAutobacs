/** The HR tab: every link is a real screen, listed once, and every HR screen in the app is on it. */
import { canSeeStaff } from '../src/lib/staff';
import { HR_LINKS } from '../src/staff/hrScreens';
import { historyBy } from '../src/staff/reports';

// Node is there when jest runs; the app itself has no Node types.
declare const require: (m: string) => any;
declare const __dirname: string;
const fs = require('fs') as { existsSync(p: string): boolean; readdirSync(p: string): string[] };
const path = require('path') as { join(...p: string[]): string };

const APP = path.join(__dirname, '..', 'app');
const links = HR_LINKS.flatMap((g) => g.links.map((l) => String(l.to)));
const exists = (to: string) => [`${to}.tsx`, `${to}/index.tsx`, `/(tabs)${to}.tsx`].some((f) => fs.existsSync(path.join(APP, f)));

test('every link opens a screen that exists, once', () => {
  expect(links.filter((l) => !exists(l))).toEqual([]);
  expect(new Set(links).size).toBe(links.length);
});

test('no HR screen is left out', () => {
  const screens = fs.readdirSync(path.join(APP, 'staff')).filter((f) => f.endsWith('.tsx')).map((f) => `/staff/${f.replace('.tsx', '')}`.replace('/index', ''));
  // Opened from another HR screen: one person, one notice, and the list itself.
  const inside = ['/staff/[id]', '/staff/notice', '/staff/tools'];
  expect(screens.filter((s) => !links.includes(s) && !inside.includes(s))).toEqual([]);
});

test('the tab follows the server: HR and admin logins (isHr) only', () => {
  const caps = { canApprove: { leave: true, fixDay: false }, canSeeToday: true, isHr: false, isHead: true };
  expect(canSeeStaff(caps)).toBe(false);
  expect(canSeeStaff(undefined)).toBe(false);
  expect(canSeeStaff({ ...caps, isHr: true })).toBe(true);
});

test('who made a change', () => {
  expect(historyBy({ actorName: 'Asha', actorRole: 'Admin' })).toBe('By Asha (Admin)');
  expect(historyBy({ actorName: 'Asha', actorRole: '' })).toBe('By Asha');
  expect(historyBy({ actorName: 'system', actorRole: 'Automatic' })).toBe('Done automatically');
});
