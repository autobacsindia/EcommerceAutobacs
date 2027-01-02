/**
 * @jest-environment node
 *
 * Keeps the staff guides honest. A guide that sends someone to a page they cannot open,
 * or tells them to press a button that was renamed, is worse than no guide:
 *   - every link is a page that exists AND is in that role's own menu;
 *   - every **button** named in a guide is really written somewhere in the panel;
 *   - each role sees its own guides and nobody else's.
 */
import fs from 'node:fs';
import path from 'node:path';
import { navFor } from '@/app/team/TeamLayoutClient';
import { allAdminNavItems } from '@/app/admin/adminNav';
import { HR_NAV } from '@/components/hr/hrNav';
import { ALL_WORKFLOWS, HR_GUIDES_FOR_ADMIN, workflowFor, workflowsFor } from './index';
import type { Viewer, Workflow } from './types';

const SRC = path.resolve(__dirname, '../..');
const staff = (team: string, isHead = false, canSell = false): Viewer => ({ role: 'staff', team, isHead, canSell });
const ROLES: [string, Viewer][] = [
  ['GTM head', staff('sales', true, true)], ['GTM lead / executive', staff('sales', false, true)], ['GTM customer support', staff('sales')],
  ...['procurement', 'operations', 'accounts', 'hr', 'marketing', 'developer'].flatMap((t): [string, Viewer][] => [[`${t} member`, staff(t)], [`${t} head`, staff(t, true)]]),
  ['admin', { role: 'admin' }],
];

/** The pages this person has in the menu, plus the calendar, whose link is the icon at the top. HR has two panels. */
function menuOf(v: Viewer): Set<string> {
  if (v.role === 'admin') return new Set(allAdminNavItems().map((i) => i.href));
  return new Set([...navFor(v.team, v.isHead, v.canSell).map((i) => i.href), '/team/company-calendar', ...(v.team === 'hr' ? [...HR_NAV.map((i) => i.href), '/hr/calendar'] : [])]);
}
const linksOf = (w: Workflow) => [w.page, ...w.steps.flatMap((s) => (s.link ? [s.link.href] : []))];
const pageFile = (href: string) => path.join(SRC, 'app', href, 'page.tsx');

describe.each(ROLES)('%s', (_name, viewer) => {
  const mine = workflowsFor(viewer);
  it('has guides', () => expect(mine.length).toBeGreaterThan(0));
  it('every link is a real page, in this role’s own menu', () => {
    const menu = menuOf(viewer);
    const bad = mine.flatMap((w) => linksOf(w).filter((h) => !menu.has(h) || !fs.existsSync(pageFile(h))).map((h) => `${w.id} → ${h}`));
    expect(bad).toEqual([]);
  });
});

describe('who sees what', () => {
  it('an admin standing in for HR gets every HR guide, with links an admin can open', () => {
    const ok = new Set([...menuOf({ role: 'admin' }), '/hr/careers', '/admin/company-calendar']);
    const hrOwn = workflowsFor(staff('hr', true)).filter((w) => w.for.some((a) => a.team === 'hr')).map((w) => w.id);
    expect(HR_GUIDES_FOR_ADMIN.map((w) => w.id)).toEqual(expect.arrayContaining(hrOwn));
    expect(HR_GUIDES_FOR_ADMIN.flatMap(linksOf).filter((h) => !ok.has(h) || !fs.existsSync(pageFile(h)))).toEqual([]);
  });
  it('head-only and seller-only guides stay with them', () => {
    const [head, lead, support] = ROLES.map(([, v]) => v);
    expect(workflowFor(head, 'approve-discounts')).toBeTruthy();
    expect(workflowFor(lead, 'approve-discounts')).toBeNull();
    expect(workflowFor(lead, 'make-a-quotation')).toBeTruthy();
    expect(workflowFor(support, 'make-a-quotation')).toBeNull();
    expect(workflowFor(support, 'follow-up-a-lead')).toBeTruthy();
    expect(workflowFor(staff('accounts'), 'follow-up-a-lead')).toBeNull();
  });
  it('an unknown guide is null', () => expect(workflowFor(ROLES[0][1], 'nope')).toBeNull());
});

describe('the content', () => {
  it('every id is unique and safe in an address', () => {
    const ids = ALL_WORKFLOWS.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
  it('step titles are unique inside a guide, and each step says what to do', () => {
    for (const w of ALL_WORKFLOWS) {
      const titles = w.steps.map((s) => s.title);
      expect([w.id, new Set(titles).size]).toEqual([w.id, titles.length]);
      expect(w.steps.length).toBeGreaterThanOrEqual(3);
      for (const s of w.steps) expect(s.do.length).toBeGreaterThan(0);
    }
  });

  it('every button, tab and field named in a guide is written in the panel', () => {
    const plain = (t: string) => t.replace(/&apos;|&rsquo;|[‘’]/g, "'").replace(/&amp;/g, '&').replace(/\\'/g, "'").replace(/\s+/g, ' ');
    const read = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      // Only real screens: the guides, the help text and the playbook also name buttons, and would vouch for each other.
      if (e.isDirectory()) return ['workflows', 'help'].includes(e.name) ? [] : read(full);
      if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name) || e.name === 'salesPlaybook.ts') return [];
      return [fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')];
    });
    const source = plain(['app/team', 'app/admin', 'app/hr', 'components', 'lib'].flatMap((d) => read(path.join(SRC, d))).join('\n'));
    const missing = ALL_WORKFLOWS.flatMap((w) => w.steps.flatMap((s) => {
      const text = [...s.do, ...(s.notes ?? []).map((n) => n.text), ...(s.choices ?? []).flatMap((c) => [c.when, c.then])].join('\n');
      const named = [...text.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]);
      const drawn = (s.screen?.items ?? []).filter((i) => i.startsWith('*')).map((i) => i.slice(1));
      return [...named, ...drawn].filter((label) => !source.includes(plain(label))).map((label) => `${w.id} / ${s.title}: ${label}`);
    }));
    expect(missing).toEqual([]);
  });
});
