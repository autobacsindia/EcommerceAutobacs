import { HELP_WEB_ONLY, helpTarget, knownHelpHrefs } from '../src/lib/help';
import { TEAM_HELP } from '../src/lib/teamFaq';
import { accessFor } from '../src/lib/roles';
import type { Me, StaffProfile } from '../src/api/types';

const staff = (p: Partial<StaffProfile> & { team: StaffProfile['team'] }): Pick<Me, 'role' | 'staff'> => ({
  role: 'staff', staff: { teamLabel: p.team, isHead: false, canSell: false, ...p },
});
const own = { companyLogin: false };

describe('Help', () => {
  test('the same content as RV web: every team has a section', () => {
    expect(TEAM_HELP.flatMap((s) => s.items).length).toBeGreaterThanOrEqual(20);
    for (const who of ['GTM', 'Procurement', 'Accounts', 'Operations']) expect(TEAM_HELP.some((s) => s.forWho === who)).toBe(true);
  });
  test('no Help link is left without a decision (an app screen, Team chat, or RV web only)', () => {
    const hrefs = [...new Set(TEAM_HELP.flatMap((s) => s.items.flatMap((i) => i.links ?? [])).map((l) => l.href))];
    const known = knownHelpHrefs();
    expect(hrefs.filter((h) => !known.includes(h))).toEqual([]);
  });
  test('a link shows only when the person\'s menu has that screen', () => {
    const seller = accessFor(staff({ team: 'sales', canSell: true }));
    const accounts = accessFor(staff({ team: 'accounts' }));
    expect(helpTarget('/team/sales/new', seller, own)).toEqual({ kind: 'screen', route: '/quotations/new' });
    expect(helpTarget('/team/sales/new', accounts, own)).toBeNull();
    expect(helpTarget('/team/refunds', accounts, own)).toEqual({ kind: 'screen', route: '/refunds' });
    expect(helpTarget('/team/refunds', seller, own)).toBeNull();
    // Bank transfers: accounts (and the admin) decide them under Approvals; a seller follows their own list; others have neither.
    expect(helpTarget('/team/bank-transfers', accounts, own)).toEqual({ kind: 'screen', route: '/approvals' });
    expect(helpTarget('/team/bank-transfers', accessFor({ role: 'admin', staff: null }), own)).toEqual({ kind: 'screen', route: '/approvals' });
    expect(helpTarget('/team/bank-transfers', seller, own)).toEqual({ kind: 'screen', route: '/bank-transfers' });
    expect(helpTarget('/team/bank-transfers', accessFor(staff({ team: 'operations' })), own)).toBeNull();
    expect(helpTarget('/team/procurement', accessFor(staff({ team: 'procurement' })), own)).toEqual({ kind: 'screen', route: '/work-queue' });
    expect(helpTarget('/team/lessons', seller, own)).toEqual({ kind: 'screen', route: '/lessons' });
  });
  test('Change password is not offered to a company login', () => {
    const a = accessFor(staff({ team: 'operations' }));
    expect(helpTarget('/team/password', a, own)).toEqual({ kind: 'screen', route: '/password' });
    expect(helpTarget('/team/password', a, { companyLogin: true })).toBeNull();
  });
  test('Team chat opens RV Chats; pages not in the app are marked RV web only; unknown links are dropped', () => {
    const a = accessFor(staff({ team: 'sales', canSell: true }));
    expect(helpTarget('/team/chat', a, own)).toEqual({ kind: 'chat' });
    for (const h of HELP_WEB_ONLY) expect(helpTarget(h, a, own)).toEqual({ kind: 'web' });
    expect(helpTarget('/team/unknown', a, own)).toBeNull();
  });
});
