/** The server pages: the role comes from the session, and another role's guide is refused by address too. */
import { render, screen } from '@testing-library/react';
import { fetchMe } from '@/app/team/staffSession';
import { WorkflowGuidePage, WorkflowListPage } from './WorkflowPages';

jest.mock('@/app/team/staffSession', () => ({ fetchMe: jest.fn() }));
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
jest.mock('@/lib/features/useFeature', () => ({ useFeatureFlags: () => undefined }));
jest.mock('@/components/staff/playbook/LivePlaybook', () => ({ DailyTargets: () => null, PointsRules: () => null }));

const signIn = (user: unknown) => (fetchMe as jest.Mock).mockResolvedValue({ success: true, user });
const staff = (team: string, over = {}) => ({ role: 'staff', staff: { team, teamLabel: team, isHead: false, roleLabel: 'Member', ...over } });
const params = (id: string) => Promise.resolve({ id });

it('lists only the signed-in role’s jobs', async () => {
  signIn(staff('accounts', { teamLabel: 'Accounts' }));
  render(await WorkflowListPage({ base: '/team/workflows' }));
  expect(screen.getByText('Accounts team')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Confirm a customer’s bank transfer/ })).toHaveAttribute('href', '/team/workflows/confirm-bank-transfer');
  expect(screen.queryByText('Follow up a lead')).not.toBeInTheDocument();
  expect(screen.queryByText('Approve the payroll')).not.toBeInTheDocument();
});

it('the admin sees the admin’s own jobs, not the teams’', async () => {
  signIn({ role: 'admin' });
  render(await WorkflowListPage({ base: '/admin/workflows' }));
  expect(screen.getByRole('link', { name: /Pay an approved request/ })).toHaveAttribute('href', '/admin/workflows/admin-pay-request');
  expect(screen.queryByText('Apply for leave')).not.toBeInTheDocument();
});

it('opens an own guide; another role’s, or an unknown one, is not found', async () => {
  signIn(staff('sales', { canSell: false }));
  render(await WorkflowGuidePage({ base: '/team/workflows', params: params('follow-up-a-lead') }));
  expect(screen.getByRole('heading', { level: 1, name: 'Follow up a lead' })).toBeInTheDocument();
  // Support cannot sell; Accounts' and the head's guides are not theirs either.
  for (const id of ['make-a-quotation', 'confirm-bank-transfer', 'approve-discounts', 'admin-payroll', 'nope']) {
    await expect(WorkflowGuidePage({ base: '/team/workflows', params: params(id) })).rejects.toThrow('NOT_FOUND');
  }
});

it('a session from before “canSell” keeps the seller’s guides, like the menu', async () => {
  signIn(staff('sales'));
  render(await WorkflowGuidePage({ base: '/team/workflows', params: params('make-a-quotation') }));
  expect(screen.getByRole('heading', { level: 1, name: 'Make a quotation' })).toBeInTheDocument();
});

it('nobody signed in (or a customer) gets nothing', async () => {
  for (const user of [null, { role: 'user' }]) {
    signIn(user);
    expect(await WorkflowListPage({ base: '/team/workflows' })).toBeNull();
    await expect(WorkflowGuidePage({ base: '/team/workflows', params: params('hot-soup') })).rejects.toThrow('NOT_FOUND');
  }
});
