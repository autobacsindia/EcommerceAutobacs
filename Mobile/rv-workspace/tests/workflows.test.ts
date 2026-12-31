/** The Workflows guides (a copy of RV web's), RV web addresses as app screens, and Home's "What is waiting". */
// Node's own modules (jest runs in Node; the app's tsconfig has no Node types).
declare const require: (m: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const { readFileSync, readdirSync } = require('fs') as { readFileSync: (p: string, enc: 'utf8') => string; readdirSync: (p: string) => string[] };
const { join } = require('path') as { join: (...p: string[]) => string };
import { createNotifyApi } from '../src/api/notify';
import type { Http } from '../src/api/http';
import type { Me } from '../src/api/types';
import { decidedElsewhere } from '../src/lib/approvals';
import { panelScreen } from '../src/lib/panelLinks';
import { accessFor } from '../src/lib/roles';
import { sectionsFor } from '../src/lib/sections';
import { waitingRows } from '../src/lib/waiting';
import { findWorkflows, groupWorkflows, myWorkflows, wordParts } from '../src/lib/workflowList';
import { ALL_WORKFLOWS } from '../src/lib/workflows';

type Who = Pick<Me, 'role' | 'staff'>;
const staff = (team: string, isHead = false, canSell = false) => ({ role: 'staff', staff: { team, teamLabel: team, isHead, canSell } }) as unknown as Who;
const admin = { role: 'admin', staff: null } as unknown as Who;
const TEAMS = ['sales', 'procurement', 'operations', 'accounts', 'hr', 'marketing', 'developer'];
const everyone = [admin, staff('sales', false, true), ...TEAMS.flatMap((t) => [staff(t), staff(t, true, t === 'sales')])];

describe('the guides', () => {
  test('are word for word RV web’s', () => {
    const web = join(__dirname, '../../../Front-end/web/src/lib/workflows');
    const own = join(__dirname, '../src/lib/workflows');
    const files = readdirSync(web).filter((f) => !/\.test\.ts$/.test(f) && f !== 'viewer.ts').sort();
    expect(readdirSync(own).sort()).toEqual(files);
    for (const f of files) {
      const mine = readFileSync(join(own, f), 'utf8').replace(/^\/\/ COPY of .*\n/, '').replace("'../panelRules'", "'@/lib/sales/panelRules'");
      expect([f, mine === readFileSync(join(web, f), 'utf8')]).toEqual([f, true]);
    }
  });

  test('everyone has some, only their own, and the menu shows the way in', () => {
    for (const me of everyone) {
      const access = accessFor(me);
      expect(myWorkflows(me, access, undefined).length).toBeGreaterThan(0);
      expect(sectionsFor(access, me).some((s) => s.id === 'workflows')).toBe(true);
    }
    const ids = (me: Who) => myWorkflows(me, accessFor(me), undefined).map((w) => w.id);
    expect(ids(staff('sales', true, true))).toContain('approve-discounts');
    expect(ids(staff('sales', false, true))).not.toContain('approve-discounts');
    expect(ids(staff('accounts'))).not.toContain('follow-up-a-lead');
  });

  test('a guide leaves the list when its feature is switched off', () => {
    const me = staff('sales', false, true);
    const pages = (flags?: Record<string, boolean>) => myWorkflows(me, accessFor(me), flags).map((w) => w.page);
    expect(pages()).toContain('/team/leads');
    expect(pages({ leads: false })).not.toContain('/team/leads');
    expect(pages({ leads: true }).length).toBe(pages().length);
  });

  test('search needs every word; groups keep every guide', () => {
    const all = [...ALL_WORKFLOWS];
    expect(findWorkflows(all, 'refund').length).toBeGreaterThan(0);
    expect(findWorkflows(all, 'refund zzz')).toEqual([]);
    expect(groupWorkflows(all).flatMap(([, l]) => l).length).toBe(all.length);
  });

  test('words on the screen are told apart', () => {
    expect(wordParts('Press **Take lead** now')).toEqual([{ text: 'Press ', button: false }, { text: 'Take lead', button: true }, { text: ' now', button: false }]);
  });
});

describe('RV web addresses', () => {
  const open = (href: string, me: Who) => panelScreen(href, accessFor(me), me);
  test('open the app screen this person has, never one they do not', () => {
    expect(open('/team/returns?tab=review', staff('operations'))).toBe('/returns');
    expect(open('/team/procurement', staff('procurement'))).toEqual({ pathname: '/work-queue', params: { queue: 'procurement' } });
    expect(open('/team/marketing/coupons', staff('marketing'))).toBe('/marketing/coupons');
    expect(open('/team/marketing/coupons', staff('operations'))).toBeNull();
    expect(open('/team/refunds', staff('operations'))).toBeNull();
    expect(open('/team', staff('hr'))).toBe('/');
    expect(open('/hr/payroll', staff('hr'))).toBeNull();
    expect(open('/team/company-calendar', staff('hr'))).toBeNull();
  });
  test('every team page a guide links to is either a screen or known to be on RV web only', () => {
    const webOnly = ['/team/chat', '/team/company-calendar', '/team/roav-points/calculator'];
    const links = ALL_WORKFLOWS.flatMap((w) => w.steps.flatMap((s) => (s.link ? [s.link.href] : []))).filter((h) => h.startsWith('/team'));
    expect([...new Set(links)].filter((h) => !webOnly.includes(h) && !everyone.some((me) => open(h, me)))).toEqual([]);
  });
});

describe('what is waiting', () => {
  test('asks for the bell’s own summary', async () => {
    const paths: string[] = [];
    const api = createNotifyApi({ get: async (p: string) => { paths.push(p); return {}; } } as unknown as Http);
    expect(await api.waiting()).toEqual([]);
    expect(paths).toEqual(['/notifications/summary']);
  });

  test('empty, quiet and already shown queues are left out; the rest open their screen', () => {
    const me = staff('accounts');
    const item = (key: string, count: number, href: string, quiet?: boolean) => ({ key, label: key, count, href, quiet });
    const rows = waitingRows([
      item('payments_to_approve', 3, '/team/payments?status=to_approve'), item('refunds_to_send', 0, '/team/refunds'), item('returns_refund', 2, '/team/return-refunds'),
      item('tasks_inbox', 9, '/team/tasks?view=inbox', true), item('pay_later_overdue', 1, '/team/pay-later?view=due'), item('something_new', 4, '/team/new-page'),
    ], accessFor(me), me, ['payments_to_approve']);
    expect(rows.map((r) => [r.key, r.href])).toEqual([
      ['returns_refund', { pathname: '/refunds', params: { tab: 'returns' } }], ['pay_later_overdue', { pathname: '/pay-later', params: { view: 'due' } }], ['something_new', null],
    ]);
  });

  test('leave says where it is decided', () => {
    expect(decidedElsewhere('leave')).toMatch(/RV Team app/);
    expect(decidedElsewhere('reels')).toBe('Decide this on RV web, under Approvals.');
  });
});
