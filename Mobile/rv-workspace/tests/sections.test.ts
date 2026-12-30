/**
 * Home's menu rules (lib/sections.ts): it only ARRANGES what lib/roles.ts
 * allows — never shows a section the role cannot open — and the shortcut data
 * saved on the phone can never crash Home, whatever it holds.
 */
import { accessFor, NO_ACCESS } from '../src/lib/roles';
import {
  countOpen, GROUPS, groupSections, MAIN_MAX, mainSections, NO_USAGE, parseUsage, searchSections, sectionsFor, SHORTCUT_MAX, shortcutsFor, togglePin,
} from '../src/lib/sections';

const staff = (team: string, isHead = false, extra: Record<string, unknown> = {}) =>
  ({ role: 'staff', staff: { team, isHead, teamLabel: team, ...extra } }) as unknown as Parameters<typeof accessFor>[0] & { role: string; staff: never };
const admin = { role: 'admin', staff: null } as unknown as ReturnType<typeof staff>;
const TEAMS = ['sales', 'accounts', 'procurement', 'operations', 'marketing', 'developer'];
const everyone = [admin, ...TEAMS.flatMap((t) => [staff(t), staff(t, true)])];
const menu = (me: ReturnType<typeof staff>) => sectionsFor(accessFor(me), me);

describe('what is listed', () => {
  it('lists nothing but Problems log for someone with no access', () => {
    expect(sectionsFor(NO_ACCESS, admin).map((s) => s.id)).toEqual(['problems']);
  });

  it('gives every section a unique id, a known group and a route', () => {
    const groups = GROUPS.map((g) => g.id);
    for (const me of everyone) {
      const list = menu(me);
      expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
      for (const s of list) {
        expect(groups).toContain(s.group);
        expect(s.label.length).toBeGreaterThan(0);
        expect(s.href).toBeTruthy();
      }
    }
  });

  it('gives the marketing team (head too) Orders — the read-only list of every order', () => {
    expect(menu(staff('marketing', true)).map((s) => s.id)).toContain('orders');
    expect(menu(staff('marketing')).map((s) => s.id)).toContain('orders');
    expect(menu(staff('developer')).map((s) => s.id)).not.toContain('orders');
  });

  it('follows the role rules: no approvals for sales, no new quotation for the admin', () => {
    expect(menu(staff('sales')).map((s) => s.id)).not.toContain('approvals');
    expect(menu(staff('accounts')).map((s) => s.id)).toContain('approvals');
    expect(menu(admin).map((s) => s.id)).not.toContain('quotation-new');
    expect(menu(admin).map((s) => s.id)).not.toContain('members');
  });

  it('puts the refunds work queue under Money and the others under Orders', () => {
    const list = menu(admin);
    expect(list.find((s) => s.id === 'queue-refunds')?.group).toBe('money');
    expect(list.find((s) => s.id === 'queue-deliveries')?.group).toBe('orders');
  });

  it('groups keep every section exactly once and drop empty groups', () => {
    for (const me of everyone) {
      const list = menu(me);
      const groups = groupSections(list);
      expect(groups.flatMap((g) => g.items).length).toBe(list.length);
      expect(groups.every((g) => g.items.length > 0)).toBe(true);
    }
  });
});

describe('main folders', () => {
  it('are only sections the person can open, at most six, never repeated', () => {
    for (const me of everyone) {
      const list = menu(me);
      const main = mainSections(list, me);
      expect(main.length).toBeGreaterThan(0);
      expect(main.length).toBeLessThanOrEqual(MAIN_MAX);
      expect(new Set(main.map((s) => s.id)).size).toBe(main.length);
      for (const s of main) expect(list).toContain(s);
    }
  });

  it('start with what each team does most', () => {
    expect(mainSections(menu(staff('accounts')), staff('accounts'))[0].id).toBe('approvals');
    const seller = staff('sales', false, { canSell: true });
    expect(mainSections(menu(seller), seller)[0].id).toBe('quotations');
    // A sales member who cannot sell (support) starts with leads instead.
    expect(mainSections(menu(staff('sales')), staff('sales'))[0].id).toBe('leads');
    expect(mainSections(menu(staff('procurement')), staff('procurement'))[0].id).toBe('queue-procurement');
    expect(mainSections(menu(staff('marketing')), staff('marketing'))[0].id).toBe('marketing');
    expect(mainSections(menu(admin), admin)[0].id).toBe('approvals');
  });

  it('fall back to common sections for a team this file does not know', () => {
    const me = staff('new-team');
    expect(mainSections(menu(me), me).length).toBeGreaterThan(0);
  });
});

describe('find', () => {
  const list = menu(admin);
  it('returns everything for an empty box', () => {
    expect(searchSections(list, '   ')).toHaveLength(list.length);
  });
  it('matches the name or the description, any case, every word', () => {
    expect(searchSections(list, 'REFUND').map((s) => s.id)).toEqual(expect.arrayContaining(['refunds', 'queue-refunds']));
    expect(searchSections(list, 'gst invoice').map((s) => s.id)).toContain('gst-invoices');
    expect(searchSections(list, 'courier').map((s) => s.id)).toContain('delivery-fees');
  });
  it('returns nothing for a word no section has', () => {
    expect(searchSections(list, 'zzzz')).toEqual([]);
  });
});

describe('shortcuts', () => {
  const list = menu(admin);

  it('reads saved data, and treats anything broken as empty', () => {
    expect(parseUsage(null)).toEqual(NO_USAGE);
    expect(parseUsage('not json')).toEqual(NO_USAGE);
    expect(parseUsage('null')).toEqual(NO_USAGE);
    expect(parseUsage('{"pinned":"x","opens":[1]}')).toEqual(NO_USAGE);
    expect(parseUsage('{"pinned":["orders",5],"opens":{"orders":3,"bad":-1,"worse":"9"}}')).toEqual({ pinned: ['orders'], opens: { orders: 3 } });
  });

  it('pins, unpins, and stops at eight pins', () => {
    let u = togglePin(NO_USAGE, 'orders');
    expect(u.pinned).toEqual(['orders']);
    expect(togglePin(u, 'orders').pinned).toEqual([]);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) u = togglePin(u, id);
    expect(u.pinned).toHaveLength(8);
    expect(togglePin(u, 'ninth')).toBe(u);
  });

  it('shows pinned first, then the most opened; one open is not "most used"', () => {
    let u = togglePin(NO_USAGE, 'suppliers');
    u = countOpen(u, 'refunds');
    for (let i = 0; i < 3; i += 1) u = countOpen(u, 'orders');
    for (let i = 0; i < 2; i += 1) u = countOpen(u, 'returns');
    expect(shortcutsFor(list, u).map((s) => s.id)).toEqual(['suppliers', 'orders', 'returns']);
  });

  it('leaves out main folders, unknown ids and sections the role lost', () => {
    const u = { pinned: ['gone'], opens: { orders: 5, approvals: 9, members: 4 } };
    expect(shortcutsFor(list, u, ['approvals']).map((s) => s.id)).toEqual(['orders']);
  });

  it('never shows more than eight', () => {
    const opens = Object.fromEntries(list.map((s, i) => [s.id, i + 2]));
    expect(shortcutsFor(list, { pinned: [], opens })).toHaveLength(SHORTCUT_MAX);
  });
});

// ── ops parity: couriers, installers, set up training, the Approvals tab ──
describe('ops parity sections', () => {
  const ids = (me: ReturnType<typeof staff>) => menu(me).map((s) => s.id);

  it('lists Courier partners for procurement, operations and accounts only', () => {
    for (const t of TEAMS) {
      expect(ids(staff(t)).includes('couriers')).toBe(['procurement', 'operations', 'accounts'].includes(t));
    }
    expect(ids(admin)).toContain('couriers');
  });

  it('lists Installers for operations (and the admin) only', () => {
    for (const t of TEAMS) for (const head of [false, true]) expect(ids(staff(t, head)).includes('installers')).toBe(t === 'operations');
    expect(ids(admin)).toContain('installers');
    // Orders waiting for an installer: the teams with a step in it. GTM and Procurement see it only
    // while the installer journey is on (withInstallerJourney, tests/installerJourney.test.ts).
    for (const t of TEAMS) expect(ids(staff(t)).includes('installer-requests')).toBe(['operations', 'sales', 'procurement'].includes(t));
    expect(ids(admin)).toContain('installer-requests');
    expect(mainSections(menu(staff('operations')), staff('operations')).map((s) => s.id)).toContain('installer-requests');
  });

  it('lists Set up training for team heads, not members, not the admin (RV web /admin)', () => {
    for (const t of TEAMS) {
      expect(ids(staff(t, true))).toContain('training-paths');
      expect(ids(staff(t))).not.toContain('training-paths');
    }
    expect(ids(admin)).not.toContain('training-paths');
  });

  it('gives the marketing head the Approvals tab (not the member), with a hint about their own kinds', () => {
    const head = menu(staff('marketing', true)).find((s) => s.id === 'approvals');
    expect(head).toBeTruthy();
    expect(head?.hint).not.toMatch(/Supplier payments/);
    expect(ids(staff('marketing'))).not.toContain('approvals');
    expect(mainSections(menu(staff('marketing', true)), staff('marketing', true)).map((s) => s.id)).toContain('approvals');
  });

  it('puts couriers and orders needing an installer in the operations main folders', () => {
    const main = mainSections(menu(staff('operations')), staff('operations')).map((s) => s.id);
    expect(main).toEqual(expect.arrayContaining(['couriers', 'installer-requests']));
  });
});

describe('GTM lead pages in the menu', () => {
  const ids = (me: Parameters<typeof menu>[0]) => menu(me).map((s) => s.id);
  it('a GTM seller gets Follow-ups, Calls and Sales coupons; only the head gets the report', () => {
    const seller = staff('sales', false, { canSell: true });
    expect(ids(seller)).toEqual(expect.arrayContaining(['follow-ups', 'calls', 'sales-coupons']));
    expect(ids(seller)).not.toContain('sales-report');
    const head = staff('sales', true, { canSell: true });
    expect(ids(head)).toContain('sales-report');
    for (const id of ['follow-ups', 'calls', 'sales-coupons', 'sales-report']) {
      expect(menu(head).find((s) => s.id === id)?.group).toBe('sales');
    }
  });
  it('support: Follow-ups and Calls, no coupons; other teams none of them', () => {
    expect(ids(staff('sales'))).toEqual(expect.arrayContaining(['follow-ups', 'calls']));
    expect(ids(staff('sales'))).not.toContain('sales-coupons');
    for (const team of ['accounts', 'procurement', 'operations', 'marketing', 'developer']) {
      const got = ids(staff(team, true));
      for (const id of ['follow-ups', 'calls', 'sales-coupons', 'sales-report']) expect(got).not.toContain(id);
    }
  });
  it('the admin: Calls and the report, not Follow-ups or coupons', () => {
    expect(ids(admin)).toEqual(expect.arrayContaining(['calls', 'sales-report']));
    expect(ids(admin)).not.toContain('follow-ups');
    expect(ids(admin)).not.toContain('sales-coupons');
  });
  it('Sales inbox and WhatsApp chats: GTM gets both; the admin only WhatsApp chats; other teams neither', () => {
    for (const me of [staff('sales'), staff('sales', true, { canSell: true })]) {
      expect(ids(me)).toEqual(expect.arrayContaining(['sales-inbox', 'whatsapp-chats']));
      expect(menu(me).find((s) => s.id === 'sales-inbox')?.group).toBe('sales');
    }
    expect(ids(admin)).toContain('whatsapp-chats');
    expect(ids(admin)).not.toContain('sales-inbox');
    for (const team of ['accounts', 'procurement', 'operations', 'marketing', 'developer']) {
      const got = ids(staff(team, true));
      expect(got).not.toContain('sales-inbox');
      expect(got).not.toContain('whatsapp-chats');
    }
  });
});

