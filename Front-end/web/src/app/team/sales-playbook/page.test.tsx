/**
 * /team/sales-playbook: the GTM team's "how we sell" page. Content from
 * lib/sales/salesPlaybook.ts — every part of the data is on the page, the menu
 * shows it to GTM only, it stays private (staff only, never crawled), and it
 * never promises what the business does not do.
 */
import fs from 'fs';
import path from 'path';
import { render, screen, within } from '@testing-library/react';
import SalesPlaybookPage from './page';
import robots from '../../robots';
import TeamLayoutClient from '../TeamLayoutClient';
import {
  CONVERSATIONS, DOS_AND_DONTS, EVIDENCE, FACTS, GLOSSARY, JOURNEY, OBJECTIONS, PANEL_STEPS, PLAYBOOK_SECTIONS, QUESTIONS,
} from '@/lib/sales/salesPlaybook';
import { GENERAL_DELIVERY_DAYS } from '@/lib/deliveryWindow';
import { RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_OURS } from '@/lib/constants';

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
jest.mock('next/navigation', () => ({ usePathname: () => '/team/sales-playbook', useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ logout: jest.fn() }) }));
jest.mock('@/hooks/queries/useTeamChat', () => ({
  useChatUnreadTotal: () => 0,
  useCanChat: () => false,
  useChatUnreadSplit: () => ({ chat: 0, updates: 0, updatesChannelId: null }),
  useChatChannels: () => ({ data: [] }),
  countedUnread: () => ({ chat: 0, updates: 0 }),
}));
jest.mock('@/hooks/queries/useNotifications', () => ({ useWaitingWork: () => ({ data: { items: [], total: 0 } }) }));
jest.mock('@/components/tasks/ProjectReminderPopup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/NewWorkPopup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/LiveWorkSync', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/staff/calls/IncomingCallCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/tasks/lateDates', () => ({ LateTasksPrompt: () => null }));
jest.mock('@/components/calls/CallProvider', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
// The live parts have their own test (components/staff/playbook/LivePlaybook.test.tsx).
jest.mock('@/components/staff/playbook/LivePlaybook', () => ({ DailyTargets: () => <p>targets</p>, PointsRules: () => <p>points rules</p> }));
jest.mock('@/components/incentives/ChampionBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/incentives/MyLevelLink', () => ({ __esModule: true, default: () => null }));

const APP = path.join(__dirname, '../..');
const SRC = path.join(APP, '..');
const routeExists = (href: string) =>
  ['page.tsx', 'page.ts'].some((f) => fs.existsSync(path.join(APP, ...href.split(/[?#]/)[0].split('/').filter(Boolean), f)));

/** Every customer-facing string in the playbook, for the "never promise" checks. */
const ALL_TEXT = JSON.stringify({ JOURNEY, OBJECTIONS, CONVERSATIONS, FACTS, DOS_AND_DONTS });

describe('the page', () => {
  it('shows the six-step journey in order', () => {
    render(<SalesPlaybookPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Sales playbook' })).toBeInTheDocument();
    expect(JOURNEY.map((s) => s.name)).toEqual(['Greet', 'Understand', 'Recommend', 'Handle doubts', 'Close', 'Follow up']);
    const steps = within(document.getElementById('journey')!).getAllByRole('heading', { level: 3 });
    expect(steps.map((h) => h.textContent?.trim())).toEqual(JOURNEY.map((s) => s.name));
  });

  it('has every do/don\'t, question, objection, example chat, word and source on it', () => {
    render(<SalesPlaybookPage />);
    for (const d of DOS_AND_DONTS) {
      expect(screen.getByText(d.do)).toBeInTheDocument();
      expect(screen.getByText(d.dont)).toBeInTheDocument();
    }
    const questions = within(document.getElementById('questions')!);
    for (const q of QUESTIONS) expect(questions.getByText(`“${q.ask}”`)).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    expect(table.getAllByRole('row')).toHaveLength(OBJECTIONS.length + 1);
    for (const o of OBJECTIONS) {
      expect(table.getByRole('rowheader', { name: `“${o.says}”` })).toBeInTheDocument();
      expect(table.getByText(o.answer)).toBeInTheDocument();
    }
    for (const c of CONVERSATIONS) {
      const chat = within(screen.getByRole('article', { name: c.title }));
      expect(chat.getAllByRole('listitem')).toHaveLength(c.lines.length);
      expect(chat.getByText(c.lesson)).toBeInTheDocument();
    }
    const words = within(document.getElementById('words')!);
    for (const t of GLOSSARY) expect(words.getByText(t.word)).toBeInTheDocument();
    for (const e of EVIDENCE) expect(screen.getByText(`Source: ${e.source}`)).toBeInTheDocument();
  });

  it('shows the work in the panel from a new lead to the review, and the live rules', () => {
    render(<SalesPlaybookPage />);
    const panel = within(document.getElementById('panel')!);
    expect(panel.getAllByRole('heading', { level: 3 })).toHaveLength(PANEL_STEPS.length);
    for (const s of PANEL_STEPS) for (const p of s.points) expect(panel.getByText(p)).toBeInTheDocument();
    const live = within(document.getElementById('points')!);
    expect(live.getByText('targets')).toBeInTheDocument();
    expect(live.getByText('points rules')).toBeInTheDocument();
  });

  it('covers the doubts customers raise most, and our real kinds of customer', () => {
    const says = OBJECTIONS.map((o) => o.says.toLowerCase()).join(' | ');
    for (const word of ['costly', 'think about it', 'amazon', 'original', 'fit my car', 'delivery', 'cod']) expect(says).toContain(word);
    const chats = JSON.stringify(CONVERSATIONS).toLowerCase();
    for (const word of ['thar', 'spacers', 'workshop', 'gst invoice']) expect(chats).toContain(word);
  });

  it('the section shortcuts jump to sections that exist', () => {
    const { container } = render(<SalesPlaybookPage />);
    const anchors = within(screen.getByRole('navigation', { name: 'Playbook sections' })).getAllByRole('link');
    expect(anchors).toHaveLength(PLAYBOOK_SECTIONS.length);
    for (const a of anchors) expect(container.querySelector(a.getAttribute('href')!)).not.toBeNull();
  });

  it('every link goes to a real panel page', () => {
    render(<SalesPlaybookPage />);
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href') || '').filter((h) => h.startsWith('/'));
    expect(hrefs.length).toBeGreaterThanOrEqual(3);
    for (const href of hrefs) expect([href, routeExists(href)]).toEqual([href, true]);
  });
});

describe('never promises what the business does not do', () => {
  it('quotes the storefront\'s own delivery and return windows', () => {
    expect(ALL_TEXT).toContain(GENERAL_DELIVERY_DAYS);
    expect(FACTS.find((f) => f.topic === 'Return — our fault')!.say).toContain(`${RETURN_WINDOW_DAYS_OURS} days`);
    expect(FACTS.find((f) => f.topic === 'Return — their own reason')!.say).toContain(`${RETURN_WINDOW_DAYS} days`);
    // No other day counts sneak in as a delivery or return promise.
    const dayCounts = [...ALL_TEXT.matchAll(/(\d+(?:–\d+)?) days/g)].map((m) => m[1]);
    const allowed = new Set([GENERAL_DELIVERY_DAYS.replace(' days', ''), '15', String(RETURN_WINDOW_DAYS), String(RETURN_WINDOW_DAYS_OURS), '2']);
    expect(dayCounts.filter((d) => !allowed.has(d))).toEqual([]);
  });

  it('quotes no prices, and never offers cash on delivery or delivery at no charge', () => {
    expect(ALL_TEXT).not.toMatch(/₹|\bRs\.?\s?\d|\d+\s?% off/i);
    expect(ALL_TEXT).not.toMatch(/free (shipping|delivery)|delivery is free/i);
    const cod = OBJECTIONS.find((o) => /COD/.test(o.says))!;
    expect(cod.answer).toMatch(/paid in advance/);
    expect(cod.answer).not.toMatch(/\byes\b/i);
  });
});

describe('staff only', () => {
  const menu = (team: string, canSell = false) => {
    const { unmount } = render(
      <TeamLayoutClient userName="Sam" team={team} teamLabel={team} isHead={false} canSell={canSell}><p>x</p></TeamLayoutClient>,
    );
    const found = screen.queryAllByRole('link', { name: /Sales playbook/ }).map((a) => a.getAttribute('href'));
    unmount();
    return found;
  };

  it('the menu shows it to GTM — sellers and customer support — and to no other team', () => {
    expect(menu('sales', true)).toContain('/team/sales-playbook');
    expect(menu('sales', false)).toContain('/team/sales-playbook');
    for (const team of ['procurement', 'accounts', 'operations', 'marketing', 'developer', 'hr']) expect([team, menu(team)]).toEqual([team, []]);
  });

  it('sits under the team layout, which checks the session and marks the panel noindex', () => {
    const layout = fs.readFileSync(path.join(APP, 'team', 'layout.tsx'), 'utf8');
    expect(layout).toMatch(/redirect\('\/login\?redirect=\/team'\)/);
    expect(layout).toMatch(/robots: \{ index: false, follow: false/);
    // No page-level metadata: SEO is the layout's, never hand-rolled here.
    expect(fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8')).not.toMatch(/generateMetadata|export const metadata/);
  });

  it('crawlers are kept out, and it is not in the sitemap', () => {
    const rules = robots().rules;
    const disallow = (Array.isArray(rules) ? rules : [rules]).flatMap((r) => r.disallow ?? []);
    expect(disallow).toContain('/team');
    expect(fs.readFileSync(path.join(APP, 'sitemap.ts'), 'utf8')).not.toContain('sales-playbook');
    expect(fs.existsSync(path.join(SRC, 'lib', 'sales', 'salesPlaybook.ts'))).toBe(true);
  });
});
