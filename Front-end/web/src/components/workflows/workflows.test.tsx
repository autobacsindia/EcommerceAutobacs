import { fireEvent, render, screen, within } from '@testing-library/react';
import { SALES_WORKFLOWS } from '@/lib/workflows/sales';
import type { Workflow } from '@/lib/workflows/types';
import WorkflowGuide, { place } from './WorkflowGuide';
import WorkflowList, { type WorkflowCard } from './WorkflowList';

let flags: Record<string, boolean> | undefined;
jest.mock('@/lib/features/useFeature', () => ({ useFeatureFlags: () => flags }));
jest.mock('@/components/staff/playbook/LivePlaybook', () => ({ DailyTargets: () => <p>live targets</p>, PointsRules: () => <p>live points</p> }));
beforeEach(() => { flags = undefined; });

const card = (id: string, title: string, over: Partial<WorkflowCard> = {}): WorkflowCard =>
  ({ id, title, group: 'Leads', icon: 'inbox', page: '/team/leads', steps: 4, keywords: '', ...over });
const cards = [
  card('a', 'Follow up a lead'),
  card('b', 'Raise a return', { group: 'After the sale', keywords: 'refund damaged' }),
  card('c', 'Plan your day', { page: '/team/calendar' }),
];
const list = () => render(<WorkflowList cards={cards} base="/team/workflows" roleLabel="GTM executive" />);
const names = () => screen.queryAllByRole('link').map((l) => l.getAttribute('href'));

describe('the list', () => {
  it('shows the names in their groups, linked, and says whose they are', () => {
    list();
    expect(screen.getByText('GTM executive')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'After the sale' })).getByRole('link', { name: /Raise a return/ })).toHaveAttribute('href', '/team/workflows/b');
    expect(names()).toHaveLength(3);
  });
  it('search finds by another word and forgives a typo; nothing found says so', () => {
    list();
    const box = screen.getByRole('searchbox', { name: 'Find a job' });
    fireEvent.change(box, { target: { value: 'refnd' } });
    expect(names()).toEqual(['/team/workflows/b']);
    expect(screen.getByRole('status')).toHaveTextContent('1 found');
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(names()).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('No job matches');
    fireEvent.change(box, { target: { value: '  ' } });
    expect(names()).toHaveLength(3);
  });
  it('a guide to a switched-off page is not listed', () => {
    flags = { calendar: false };
    list();
    expect(names()).toEqual(['/team/workflows/a', '/team/workflows/b']);
  });
});

describe('the step map', () => {
  it('snakes: left to right, down, then back', () => {
    expect([0, 3, 4, 7, 8].map((i) => place(i, 4))).toEqual([
      { col: 1, row: 1, turn: 'right' }, { col: 4, row: 1, turn: 'down' }, { col: 4, row: 2, turn: 'left' }, { col: 1, row: 2, turn: 'down' }, { col: 1, row: 3, turn: 'right' },
    ]);
  });
});

describe('a guide', () => {
  const lead = SALES_WORKFLOWS.find((w) => w.id === 'follow-up-a-lead') as Workflow;
  const step = (name: RegExp) => within(screen.getByRole('list', { name: /^Steps/ })).getByRole('button', { name });
  const open = () => screen.getByRole('region').getAttribute('aria-label');

  it('opens on step 1, and shows what the pressed step says, its rule and its link', () => {
    render(<WorkflowGuide workflow={lead} base="/team/workflows" />);
    expect(open()).toBe('Step 1: Open the Sales inbox');
    fireEvent.click(step(/Contact the customer/));
    expect(open()).toBe('Step 5: Contact the customer');
    expect(step(/Contact the customer/)).toHaveAttribute('aria-expanded', 'true');
    expect(step(/Open the Sales inbox/)).toHaveAttribute('aria-expanded', 'false');
    const detail = within(screen.getByRole('region'));
    expect(detail.getByText(/counts in your daily target only if/)).toHaveTextContent(/^Rule\./);
    expect(detail.getByRole('link', { name: 'Open Sales inbox' })).toHaveAttribute('href', '/team/sales-inbox');
  });
  it('Next and Before walk the steps and move the focus with them', () => {
    render(<WorkflowGuide workflow={lead} base="/team/workflows" />);
    expect(screen.queryByRole('button', { name: 'Step before' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(open()).toBe('Step 2: Select a lead');
    expect(step(/Select a lead/)).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Step before' }));
    expect(open()).toBe('Step 1: Open the Sales inbox');
    fireEvent.click(step(/Finish and save/));
    expect(screen.getByRole('button', { name: 'Next step' })).toBeDisabled();
  });
  it('shows the live target, not a typed number', () => {
    render(<WorkflowGuide workflow={SALES_WORKFLOWS.find((w) => w.id === 'reach-daily-target') as Workflow} base="/team/workflows" />);
    expect(screen.getByText('live targets')).toBeInTheDocument();
  });
  it('says when somebody else does the step', () => {
    render(<WorkflowGuide workflow={SALES_WORKFLOWS.find((w) => w.id === 'record-a-bank-transfer') as Workflow} base="/team/workflows" />);
    fireEvent.click(step(/Accounts checks the bank/));
    expect(within(screen.getByRole('region')).getByText(/Accounts does this/)).toBeInTheDocument();
  });
});
