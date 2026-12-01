/**
 * The Problems screens.
 *
 * What must hold:
 *   - the list says loading / empty / error (with retry); tabs and filters reach the server; "Show more" sends the cursor
 *   - "My team" / "Everyone" only for a head / the admin
 *   - the report form needs a title, sends one clientId, and goes to the new problem
 *   - a try needs words AND whether it worked; resolving needs "how I solved it"
 *   - the page shows what the SERVER answered (never optimistic): status, dates, how long it took
 *   - someone who is not the author sees no edit, try, resolve or reopen controls
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProblemList from './ProblemList';
import NewProblem from './NewProblem';
import ProblemDetail from './ProblemDetail';
import { durationLabel, type Problem, type ProblemMeta } from './types';

const get = jest.fn();
const post = jest.fn();
const patch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a), delete: jest.fn(),
  },
}));
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a>,
}));

const meta = (over: Partial<ProblemMeta> = {}): ProblemMeta => ({
  tabs: ['mine', 'solved', 'all'],
  statuses: [{ value: 'open', label: 'Open' }, { value: 'trying', label: 'Trying solutions' }, { value: 'resolved', label: 'Resolved' }],
  outcomes: [],
  teams: [{ value: 'operations', label: 'Operations' }, { value: 'sales', label: 'GTM' }],
  isAdmin: false, headOf: null,
  limits: { title: 200, text: 5000, files: 20, filesPerUpload: 10 },
  ...over,
});
const problem = (over: Partial<Problem> = {}): Problem => ({
  id: 'P1', title: 'Courier pickup failing', status: 'open', statusLabel: 'Open', by: 'Ravi', byId: 'U1', mine: true,
  team: 'operations', teamLabel: 'Operations', attemptCount: 0, createdAt: '2026-11-20T04:30:00Z', updatedAt: '2026-11-20T04:30:00Z',
  resolvedAt: null, timeToResolveMs: null, canEdit: true, description: 'No pickup for 2 days', resolution: '', attempts: [], files: [],
  reopenedAt: null, ...over,
});
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const routeGet = (routes: Record<string, unknown>) => get.mockImplementation((url: string) => {
  const hit = Object.keys(routes).find((k) => url.startsWith(k));
  if (!hit) return Promise.reject(new Error(url));
  const v = routes[hit];
  return v instanceof Error ? Promise.reject(v) : Promise.resolve(typeof v === 'function' ? v(url) : v);
});

beforeEach(() => { jest.clearAllMocks(); get.mockReset(); post.mockReset(); patch.mockReset(); });

describe('list', () => {
  test('empty, then error with a retry', async () => {
    routeGet({ '/staff/problems/meta': meta(), '/staff/problems?': { problems: [], nextCursor: null } });
    wrap(<ProblemList base="/team/problems" />);
    expect(await screen.findByText('You have not reported any problems.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Report a problem/ })).toHaveAttribute('href', '/team/problems/new');
  });

  test('an error offers a retry', async () => {
    routeGet({ '/staff/problems/meta': meta(), '/staff/problems?': new Error('x') });
    wrap(<ProblemList base="/team/problems" />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  test('tabs and filters go to the server; a solved row shows the fix and how long it took; Show more sends the cursor', async () => {
    const solved = problem({ id: 'P2', status: 'resolved', statusLabel: 'Resolved', mine: false, by: 'Asha', resolvedAt: '2026-11-23T04:30:00Z', timeToResolveMs: 3 * 86_400_000, resolutionPreview: 'Use the courier panel' });
    routeGet({
      '/staff/problems/meta': meta(),
      '/staff/problems?': (url: string) => (url.includes('cursor=') ? { problems: [problem({ id: 'P9', title: 'Older one' })], nextCursor: null } : { problems: [solved], nextCursor: 'C1' }),
    });
    wrap(<ProblemList base="/team/problems" />);
    // A member sees two tabs, not "My team" / "Everyone".
    expect(await screen.findByRole('tab', { name: 'Solved by the team' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'My team' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Solved by the team' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/tab=solved/)));
    fireEvent.change(screen.getByRole('combobox', { name: 'Department' }), { target: { value: 'operations' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'updated' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/tab=solved&sort=updated&team=operations/)));

    expect(await screen.findByText('Use the courier panel')).toBeInTheDocument();
    expect(screen.getByText(/took 3 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Older one')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(expect.stringMatching(/cursor=C1/));
  });

  test('a head gets "My team"', async () => {
    routeGet({ '/staff/problems/meta': meta({ headOf: 'operations' }), '/staff/problems?': { problems: [], nextCursor: null } });
    wrap(<ProblemList base="/team/problems" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My team' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/tab=all/)));
  });
});

describe('report form', () => {
  test('needs a title; sends title, description and a clientId; then opens the problem', async () => {
    post.mockResolvedValue({ problem: problem({ id: 'NEW1' }) });
    wrap(<NewProblem base="/team/problems" />);
    const submit = screen.getByRole('button', { name: 'Report problem' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '  Printer offline ' } });
    fireEvent.change(screen.getByRole('textbox', { name: /What is happening/ }), { target: { value: 'Since Monday' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/team/problems/NEW1'));
    expect(post).toHaveBeenCalledWith('/staff/problems', expect.objectContaining({
      title: 'Printer offline', description: 'Since Monday', clientId: expect.stringMatching(/^problem-/),
    }));
  });

  test("the server's refusal is shown, and nothing navigates", async () => {
    post.mockRejectedValue(Object.assign(new Error('x'), { rawData: { message: 'A title is required.' } }));
    wrap(<NewProblem base="/team/problems" />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Report problem' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A title is required.');
    expect(push).not.toHaveBeenCalled();
  });
});

describe('status flow', () => {
  test('a try needs words and an outcome; the timeline and status come from the server', async () => {
    routeGet({ '/staff/problems/P1': { problem: problem() } });
    post.mockResolvedValue({ problem: problem({
      status: 'trying', statusLabel: 'Trying solutions', attemptCount: 1,
      attempts: [{ id: 'A1', text: 'Rebooked pickup', outcome: 'failed', outcomeLabel: 'Did not work', by: 'Ravi', at: '2026-11-21T04:30:00Z' }],
    }) });
    wrap(<ProblemDetail id="P1" base="/team/problems" />);
    expect(await screen.findByText('Nothing tried yet.')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add to timeline' });
    fireEvent.change(screen.getByRole('textbox', { name: /What did you try/ }), { target: { value: 'Rebooked pickup' } });
    expect(add).toBeDisabled(); // no outcome yet
    fireEvent.click(screen.getByRole('radio', { name: 'Did not work' }));
    fireEvent.click(add);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/problems/P1/attempts', { text: 'Rebooked pickup', outcome: 'failed' }));
    const timeline = await screen.findByRole('region', { name: 'What was tried' });
    expect(within(timeline).getByText('Rebooked pickup')).toBeInTheDocument();
    expect(within(timeline).getByText('Did not work')).toBeInTheDocument();
    expect(screen.getByText('Trying solutions')).toBeInTheDocument();
  });

  test('resolve needs "how I solved it", then shows the date and how long it took; reopen goes back', async () => {
    routeGet({ '/staff/problems/P1': { problem: problem({ status: 'trying', statusLabel: 'Trying solutions' }) } });
    const resolved = problem({ status: 'resolved', statusLabel: 'Resolved', resolution: 'Raise it on the courier panel', resolvedAt: '2026-11-22T04:30:00Z', timeToResolveMs: 2 * 86_400_000 });
    post.mockImplementation((url: string) => Promise.resolve({
      problem: url.endsWith('/resolve') ? resolved : problem({ status: 'trying', statusLabel: 'Trying solutions', resolution: 'Raise it on the courier panel' }),
    }));
    wrap(<ProblemDetail id="P1" base="/team/problems" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark resolved' }));
    const save = screen.getAllByRole('button', { name: 'Mark resolved' }).at(-1)!;
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /How did you solve it/ }), { target: { value: 'Raise it on the courier panel' } });
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/problems/P1/resolve', { resolution: 'Raise it on the courier panel' }));
    const how = await screen.findByRole('region', { name: 'How it was solved' });
    expect(within(how).getByText('Raise it on the courier panel')).toBeInTheDocument();
    expect(within(how).getByText(/took 2 days/)).toBeInTheDocument();
    // Resolved: no more tries until reopened.
    expect(screen.queryByRole('button', { name: 'Add to timeline' })).not.toBeInTheDocument();

    fireEvent.click(within(how).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/problems/P1/reopen', {}));
    expect(await screen.findByRole('button', { name: 'Add to timeline' })).toBeInTheDocument();
  });

  test('someone else reading a solved problem gets no controls', async () => {
    routeGet({ '/staff/problems/P1': { problem: problem({ status: 'resolved', statusLabel: 'Resolved', mine: false, canEdit: false, by: 'Asha', resolution: 'Restart the router', resolvedAt: '2026-11-22T04:30:00Z', timeToResolveMs: 3_000_000 }) } });
    wrap(<ProblemDetail id="P1" base="/team/problems" />);
    expect(await screen.findByText('Restart the router')).toBeInTheDocument();
    expect(screen.getByText(/took under an hour/)).toBeInTheDocument();
    for (const name of ['Reopen', 'Mark resolved', 'Add to timeline', 'Edit title and description']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  test('a problem that cannot be loaded says so', async () => {
    routeGet({ '/staff/problems/P1': new Error('404') });
    wrap(<ProblemDetail id="P1" base="/team/problems" />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
  });
});

test('durationLabel', () => {
  expect(durationLabel(null)).toBe('');
  expect(durationLabel(10 * 60_000)).toBe('under an hour');
  expect(durationLabel(3_600_000)).toBe('1 hour');
  expect(durationLabel(5 * 3_600_000)).toBe('5 hours');
  expect(durationLabel(86_400_000)).toBe('1 day');
});
