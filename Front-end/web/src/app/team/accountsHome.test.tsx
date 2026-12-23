/** The Accounts home page: a card for each daily job, each to a page that is in their menu. */
import { render, screen } from '@testing-library/react';
import TeamHome from './page';

const user = { name: 'Test', role: 'staff', staff: { team: 'accounts', teamLabel: 'Accounts', isHead: false, canSell: false } };
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user }) }));
jest.mock('@/components/staff/salesActivity/DailyTargetCard', () => ({ __esModule: true, default: () => null }));

it('has every "To do today" page of the menu', () => {
  render(<TeamHome />);
  const cards = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
  for (const href of ['/team/approvals', '/team/bank-transfers', '/team/extra-charges', '/team/refunds', '/team/gst-invoices', '/team/payments', '/team/extra-received']) {
    expect(cards).toContain(href);
  }
  expect(new Set(cards).size).toBe(cards.length);
});
