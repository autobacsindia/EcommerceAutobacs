/**
 * The menu layout only moves links: it never drops one, never shows one twice,
 * and a page nobody placed still shows (in "Other") instead of vanishing.
 */
import { layoutTeamNav, TEAM_MORE_HREFS } from './teamNavLayout';

const links = (...hrefs: string[]) => hrefs.map((href) => ({ href }));
const flat = (out: ReturnType<typeof layoutTeamNav<{ href: string }>>) =>
  [...out.sections.flatMap((s) => s.items), ...out.more].map((i) => i.href);

it('puts the shared top block first, with no heading, in the daily order', () => {
  const { sections } = layoutTeamNav(links('/team/chat', '/team/sprocket', '/team', '/team/delays', '/team/tasks', '/team/hot-soup'), 'operations');
  expect(sections).toEqual([{ items: links('/team', '/team/hot-soup', '/team/tasks', '/team/delays', '/team/chat', '/team/sprocket') }]);
});

it('a page no group names is kept, under "Other", after Problems and Payments', () => {
  const { sections } = layoutTeamNav(links('/team', '/team/brand-new-page', '/team/payments', '/team/another-new', '/team/problems'), 'operations');
  expect(sections[sections.length - 1]).toEqual({ title: 'Other', items: links('/team/problems', '/team/payments', '/team/brand-new-page', '/team/another-new') });
});

it('a team with no layout of its own still gets every link', () => {
  const given = ['/team', '/team/tasks', '/team/site-errors', '/team/payments', '/team/help'];
  const out = layoutTeamNav(links(...given), 'a-future-team');
  expect(flat(out).sort()).toEqual([...given].sort());
  expect(out.more).toEqual(links('/team/help'));
});

it('drops a group the person has no pages for, and never invents a link', () => {
  const { sections, more } = layoutTeamNav(links('/team', '/team/suppliers'), 'accounts');
  expect(sections).toEqual([{ items: links('/team') }, { title: 'Money to follow', items: links('/team/suppliers') }]);
  expect(more).toEqual([]);
});

it('the same page lands in a different group for a different team', () => {
  const group = (team: string) => layoutTeamNav(links('/team/returns'), team).sections[0].title;
  expect(group('sales')).toBe('After the sale');
  expect(group('procurement')).toBe('Orders');
  expect(group('marketing')).toBe('Needs my action');
});

it('"More" holds the team\'s rarely-used pages first, then the shared ones in the order given', () => {
  const { more } = layoutTeamNav(links('/team/help', '/team/lessons', '/team/past-sales', '/team/delivery-fees'), 'sales');
  // Delivery fees is procurement's rarely-used page, not GTM's: for GTM it is not under "More".
  expect(more).toEqual(links('/team/past-sales', '/team/help', '/team/lessons'));
});

it('every link comes back exactly once, even if it was given twice', () => {
  const given = ['/team', '/team/orders', '/team/orders', ...TEAM_MORE_HREFS, '/team/past-sales', '/team/x'];
  for (const team of ['sales', 'procurement', 'accounts', 'operations', 'marketing', 'developer', 'hr']) {
    const hrefs = flat(layoutTeamNav(links(...given), team));
    expect(hrefs.sort()).toEqual([...new Set(given)].sort());
  }
});

it('GTM: the sales playbook sits with the leads, for sellers and customer support alike', () => {
  const { sections } = layoutTeamNav(links('/team/sales-playbook', '/team/leads', '/team/sales/new'), 'sales');
  expect(sections).toEqual([
    { title: 'Leads', items: links('/team/leads', '/team/sales-playbook') },
    { title: 'Selling', items: links('/team/sales/new') },
  ]);
});
