import { chatLook, isBetweenTeams } from '../src/lib/chatLook';
import { filterChannels, filterCounts } from '../src/lib/channels';
import { chan } from './fixtures';

const pair = (id: string, name: string, key: string) => chan({ id, kind: 'space', audience: 'teams', key, name });
const team = (t: string) => chan({ id: `t-${t}`, kind: 'space', audience: 'team', key: `team:${t}`, team: t, name: t });

test('a one-to-one chat has no icon (it shows the person)', () => {
  expect(chatLook(chan({ id: 'p' }))).toBeNull();
});

test('Team Report, each team space, private spaces', () => {
  expect(chatLook(chan({ id: 'c', kind: 'space', key: 'company', audience: 'all', name: 'Team Report' }))?.icon).toBe('megaphone');
  expect(chatLook(team('accounts'))?.icon).toBe('calculator');
  expect(chatLook(team('developer'))?.icon).toBe('code-slash');
  expect(chatLook(team('sales'))?.icon).toBe('rocket');
  expect(chatLook(chan({ id: 'm', kind: 'space', audience: 'members', name: 'Leads' }))?.icon).toBe('lock-closed');
});

test('every team space looks different', () => {
  const teams = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'];
  const looks = teams.map((t) => JSON.stringify(chatLook(team(t))));
  expect(new Set(looks).size).toBe(teams.length);
});

test('between teams shows the other team (the reader’s own team is named first)', () => {
  expect(chatLook(pair('x', 'Developer & Accounts', 'pair:accounts:developer'))?.icon).toBe('calculator');
  expect(chatLook(pair('y', 'Developer & GTM', 'pair:developer:sales'))?.icon).toBe('rocket');
  expect(chatLook(pair('z', 'Accounts & Developer', 'pair:accounts:developer'))?.icon).toBe('code-slash');
  // An unknown team still gets an icon rather than nothing.
  expect(chatLook(pair('w', 'Foo & Bar', 'pair:bar:foo'))?.icon).toBe('swap-horizontal');
});

test('topic spaces and groups: icon from the name, else a stable pick', () => {
  expect(chatLook(chan({ id: 's1', kind: 'space', audience: 'team', name: 'website-products' }))?.icon).toBe('globe');
  const g = chan({ id: 'g1', group: true, name: 'Anu and Ravi' });
  expect(chatLook(g)).toEqual(chatLook(g));
  expect(chatLook(g)?.icon).toBeTruthy();
});

test('four tabs: Spaces and Between teams split like the web chat', () => {
  const list = [
    chan({ id: 'dm' }),
    chan({ id: 'grp', group: true, name: 'Anu and Ravi' }),
    team('developer'),
    pair('p1', 'Developer & GTM', 'pair:developer:sales'),
    pair('p2', 'Developer & Accounts', 'pair:accounts:developer'),
  ];
  expect(isBetweenTeams(list[3])).toBe(true);
  expect(filterChannels(list, 'spaces', '').map((c) => c.id)).toEqual(['grp', 't-developer']);
  expect(filterChannels(list, 'teams', '').map((c) => c.id)).toEqual(['p1', 'p2']);
  expect(filterCounts(list)).toMatchObject({ spaces: 2, teams: 2 });
});
