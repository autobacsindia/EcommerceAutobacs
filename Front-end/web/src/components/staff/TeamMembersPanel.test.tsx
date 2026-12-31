/**
 * Adding people with a company login, and resetting one. The server enforces
 * who may do what; these pin what the admin/head sees and sends.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import TeamMembersPanel, { generateTempPassword } from './TeamMembersPanel';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a), delete: jest.fn() },
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { _id: 'admin', role: 'admin' } }) }));
// The member list's search, role filter and sort live in the page address.
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);

const team = (members: unknown[] = []) => ({
  success: true, team: 'sales', teamLabel: 'Sales', canManage: true, members, invites: [],
});
const sam = {
  id: 'u1', name: 'Sam Kumar', email: '', phone: '9876543210', isHead: false, addedAt: '2026-10-15T00:00:00Z',
  username: 'sam.sales', companyAccount: true,
};
const ravi = {
  id: 'u2', name: 'Ravi', email: 'ravi@gmail.com', phone: '9876543211', isHead: false, addedAt: '2026-10-15T00:00:00Z',
  username: null, companyAccount: false,
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  addressBar.reset('/admin/staff');
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('company logins', () => {
  it('creates one by default and shows the sign-in details once', async () => {
    get.mockResolvedValue(team());
    post.mockResolvedValue({ success: true, member: sam });
    render(<TeamMembersPanel team="sales" allowHeadInvite />);

    fireEvent.change(await screen.findByLabelText('Full name'), { target: { value: 'Sam Kumar' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Sam Sales' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText('First password'), { target: { value: 'Temporary#2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Create login/ }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/accounts', expect.objectContaining({
      name: 'Sam Kumar', username: 'samsales', phone: '9876543210', password: 'Temporary#2026', team: 'sales', isHead: false,
    })));
    const box = await screen.findByRole('status');
    expect(box).toHaveTextContent('Account created for Sam Kumar');
    expect(box).toHaveTextContent('samsales');
    expect(box).toHaveTextContent('Temporary#2026');
    fireEvent.click(within(box).getByText(/hide these details/));
    expect(screen.queryByText('Temporary#2026')).toBeNull();
  });

  it('lists a company account by username; only it gets "Change password"', async () => {
    get.mockResolvedValue(team([sam, ravi]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const samRow = (await screen.findByText('Sam Kumar')).closest('tr')!;
    const raviRow = screen.getByText('Ravi').closest('tr')!;
    expect(within(samRow).getByText('sam.sales')).toBeInTheDocument();
    expect(within(samRow).getByText('Company')).toBeInTheDocument();
    expect(within(raviRow).getByText('ravi@gmail.com')).toBeInTheDocument();
    expect(within(raviRow).queryByRole('button', { name: /Change password/ })).toBeNull();
    expect(within(samRow).getByRole('button', { name: /Change password/ })).toBeInTheDocument();
  });

  it('the admin types the new password (or generates one) and it is shown once', async () => {
    get.mockResolvedValue(team([sam]));
    post.mockResolvedValue({ success: true, member: sam });
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const samRow = (await screen.findByText('Sam Kumar')).closest('tr')!;
    fireEvent.click(within(samRow).getByRole('button', { name: /Change password/ }));

    const form = screen.getByRole('form', { name: /Change password for Sam Kumar/ });
    fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'AdminChose#2026' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save password' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/members/u1/password', { password: 'AdminChose#2026' }));
    // Two status lines now: the new password box and the member count — the box is the one with the password.
    expect(await screen.findByText('AdminChose#2026')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: /Change password for/ })).toBeNull();
  });

  it('Generate fills a strong password into the change form', async () => {
    get.mockResolvedValue(team([sam]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    fireEvent.click(within((await screen.findByText('Sam Kumar')).closest('tr')!).getByRole('button', { name: /Change password/ }));
    const form = screen.getByRole('form', { name: /Change password for Sam Kumar/ });
    fireEvent.click(within(form).getByRole('button', { name: 'Generate' }));
    expect((within(form).getByLabelText('New password') as HTMLInputElement).value.length).toBeGreaterThanOrEqual(12);
  });

  it('still offers an email invite', async () => {
    get.mockResolvedValue(team());
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    fireEvent.click(await screen.findByRole('tab', { name: /Invite by email/ }));
    expect(screen.getByPlaceholderText('Email (their own)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send invite/ })).toBeInTheDocument();
  });
});

describe('Password column', () => {
  const urlOf = (u: unknown) => String(u);
  const answer = (passwords: Record<string, string | null>) => (url: unknown) => {
    const m = urlOf(url).match(/^\/staff\/members\/(\w+)\/password$/);
    return Promise.resolve(m ? { success: true, password: passwords[m[1]] ?? null, reason: passwords[m[1]] ? null : 'not_saved' }
      : team([{ ...sam, canViewPassword: true }, { ...ravi, canViewPassword: true }, { ...sam, id: 'u3', name: 'Hana Head', username: 'hana.head', isHead: true, canViewPassword: false }]));
  };

  it('hidden until "Show", fetched from the server each time; Hide puts it away', async () => {
    get.mockImplementation(answer({ u1: 'Temporary#2026' }));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const samRow = (await screen.findByText('Sam Kumar')).closest('tr')!;
    expect(screen.getByRole('columnheader', { name: 'Password' })).toBeInTheDocument();
    expect(within(samRow).queryByText('Temporary#2026')).toBeNull();

    fireEvent.click(within(samRow).getByRole('button', { name: "Show Sam Kumar's password" }));
    expect(await within(samRow).findByText('Temporary#2026')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/members/u1/password');

    fireEvent.click(within(samRow).getByRole('button', { name: /Hide/ }));
    expect(within(samRow).queryByText('Temporary#2026')).toBeNull();
    fireEvent.click(within(samRow).getByRole('button', { name: "Show Sam Kumar's password" }));
    await within(samRow).findByText('Temporary#2026');
    expect(get.mock.calls.filter(([u]) => urlOf(u).endsWith('/password'))).toHaveLength(2);
  });

  it('a password that was never saved says how to get one; no button for people you may not see', async () => {
    get.mockImplementation(answer({}));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const samRow = (await screen.findByText('Sam Kumar')).closest('tr')!;
    fireEvent.click(within(samRow).getByRole('button', { name: "Show Sam Kumar's password" }));
    expect(await within(samRow).findByText(/Not saved — use Change password/)).toBeInTheDocument();

    const raviRow = screen.getByText('Ravi').closest('tr')!;
    fireEvent.click(within(raviRow).getByRole('button', { name: "Show Ravi's password" }));
    expect(await within(raviRow).findByText(/Not saved — set when they next change it/)).toBeInTheDocument();

    const headRow = screen.getByText('Hana Head').closest('tr')!;
    expect(within(headRow).queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('after Change password, a password shown earlier is hidden again', async () => {
    get.mockImplementation(answer({ u1: 'Temporary#2026' }));
    post.mockResolvedValue({ success: true, member: sam });
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const samRow = (await screen.findByText('Sam Kumar')).closest('tr')!;
    fireEvent.click(within(samRow).getByRole('button', { name: "Show Sam Kumar's password" }));
    await within(samRow).findByText('Temporary#2026');

    fireEvent.click(within(samRow).getByRole('button', { name: /Change password/ }));
    fireEvent.change(screen.getByPlaceholderText(/New password/i), { target: { value: 'AdminChose#2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Save password/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/members/u1/password', { password: 'AdminChose#2026' }));
    await waitFor(() => expect(within(samRow).queryByText('Temporary#2026')).toBeNull());
  });
});

describe('generateTempPassword', () => {
  it('is long, unambiguous and different every time', () => {
    const a = generateTempPassword();
    const b = generateTempPassword();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(12);
    expect(a.slice(0, -2)).not.toMatch(/[0O1lI]/);
  });
});

describe('GTM roles', () => {
  it('a new GTM login gets a role (lead by default, executive or customer support)', async () => {
    get.mockResolvedValue(team());
    post.mockResolvedValue({ success: true, member: sam });
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    fireEvent.change(await screen.findByLabelText('Full name'), { target: { value: 'Esha' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'esha.exec' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText('First password'), { target: { value: 'Temporary#2026' } });
    expect(screen.getByRole('radio', { name: /GTM lead/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /GTM executive/ }));
    fireEvent.click(screen.getByRole('button', { name: /Create login/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/accounts', expect.objectContaining({ subRole: 'executive', isHead: false })));
  });

  it('a GTM head has no role, and other teams never see the role picker', async () => {
    get.mockResolvedValue(team());
    const { unmount } = render(<TeamMembersPanel team="sales" allowHeadInvite />);
    fireEvent.click(await screen.findByLabelText(/Make this person the GTM head/));
    expect(screen.queryByRole('radio', { name: /GTM lead/ })).toBeNull();
    unmount();
    get.mockResolvedValue({ ...team(), team: 'procurement', teamLabel: 'Procurement' });
    render(<TeamMembersPanel team="procurement" allowHeadInvite />);
    await screen.findByLabelText('Full name');
    expect(screen.queryByRole('radio', { name: /GTM lead/ })).toBeNull();
  });

  it('shows each member by role', async () => {
    get.mockResolvedValue(team([{ ...sam, roleLabel: 'GTM executive', subRole: 'executive' }]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const row = (await screen.findByText('Sam Kumar')).closest('tr')!;
    expect(within(row).getByText('GTM executive')).toBeInTheDocument();
  });

  it('admin edits a member: name, mobile, username, team, role', async () => {
    window.confirm = jest.fn(() => true);
    get.mockResolvedValue(team([sam]));
    put.mockResolvedValue({ success: true, member: sam });
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const row = (await screen.findByText('Sam Kumar')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: /Edit/ }));
    const form = screen.getByRole('form', { name: 'Edit Sam Kumar' });
    fireEvent.change(within(form).getByLabelText('Full name'), { target: { value: 'Sam K' } });
    fireEvent.change(within(form).getByLabelText('Username (sign-in)'), { target: { value: 'sam.gtm' } });
    fireEvent.change(within(form).getByLabelText('Team'), { target: { value: 'procurement' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/staff/members/u1', {
      name: 'Sam K', phone: '9876543210', username: 'sam.gtm', team: 'procurement', isHead: false,
    }));
    // A team change asks first, because it signs them out.
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/signed out/));
  });

  it('the admin sees "Delete", which keeps their history', async () => {
    window.confirm = jest.fn(() => false);
    get.mockResolvedValue(team([sam]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    const row = (await screen.findByText('Sam Kumar')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: /Delete/ }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/past work .* stays/));
    expect(post).not.toHaveBeenCalledWith('/staff/members/u1/deactivate', {});
  });
});

describe('finding someone in the list', () => {
  const head = { ...ravi, id: 'u3', name: 'Anil Head', email: 'anil@autobacs.in', isHead: true, roleLabel: 'GTM head', phone: '9000000003', addedAt: '2026-09-01T00:00:00Z' };
  /** The member count line (the page has other status lines, e.g. a new password). */
  const counted = (text: string) => waitFor(() => expect(screen.getAllByRole('status').map((e) => e.textContent)).toContain(text));
  const lead = { ...sam, roleLabel: 'GTM lead', addedAt: '2026-10-20T00:00:00Z' };
  const names = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);

  it('searches name, login, email and mobile — every word must match — and keeps it in the address', async () => {
    get.mockResolvedValue(team([lead, ravi, head]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    await counted('3 members found');
    expect(names()).toEqual(['Anil Head', 'Ravi', 'Sam Kumar']); // name A–Z by default

    fireEvent.change(screen.getByLabelText('Search team members'), { target: { value: 'sam.sales' } });
    await waitFor(() => expect(names()).toEqual(['Sam Kumar']));
    expect(addressBar.search).toBe('q=sam.sales');
    await counted('1 member found');

    fireEvent.change(screen.getByLabelText('Search team members'), { target: { value: 'ravi 3211' } });
    await waitFor(() => expect(names()).toEqual(['Ravi']));
    fireEvent.change(screen.getByLabelText('Search team members'), { target: { value: 'ravi 0003' } });
    await waitFor(() => expect(screen.getByText('No one matches — try fewer words or clear the filters.')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Clear all/ }));
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(addressBar.search).toBe('');
  });

  it('filters by role and sorts by when they were added', async () => {
    get.mockResolvedValue(team([lead, ravi, head]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    await counted('3 members found');
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'GTM head' } });
    await waitFor(() => expect(names()).toEqual(['Anil Head']));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'recent' } });
    await waitFor(() => expect(names()).toEqual(['Sam Kumar', 'Ravi', 'Anil Head']));
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'oldest' } });
    await waitFor(() => expect(names()).toEqual(['Anil Head', 'Ravi', 'Sam Kumar']));
  });

  it('opens from a link with the search already applied; a role nobody has is ignored', async () => {
    addressBar.search = 'q=ravi&role=Wizard';
    get.mockResolvedValue(team([lead, ravi, head]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    await waitFor(() => expect(names()).toEqual(['Ravi']));
    expect(screen.getByLabelText('Search team members')).toHaveValue('ravi');
  });

  it('an empty team shows no search bar', async () => {
    get.mockResolvedValue(team([]));
    render(<TeamMembersPanel team="sales" allowHeadInvite />);
    expect(await screen.findByText('No one on this team yet.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search team members')).toBeNull();
  });
});

it('marks someone whose last day has passed, and still lets the admin remove them', async () => {
  get.mockResolvedValue(team([{ ...sam, leftOn: '2026-11-23' }, { ...ravi, leftOn: null }]));
  render(<TeamMembersPanel team="sales" allowHeadInvite />);
  const row = (await screen.findByText(/Left 23 Nov/)).closest('tr') as HTMLElement;
  expect(within(row).getByText('Sam Kumar')).toBeInTheDocument();
  expect(within(row).getByRole('button', { name: /Delete/ })).toBeEnabled();
  expect(screen.getAllByText(/^Left /)).toHaveLength(1);
});
