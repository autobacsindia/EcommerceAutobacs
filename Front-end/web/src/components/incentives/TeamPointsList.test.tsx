import { render, screen, within } from '@testing-library/react';
import TeamPointsList from './TeamPointsList';

let team: { data?: unknown; isLoading?: boolean; error?: unknown } = {};
jest.mock('@/hooks/queries/useIncentives', () => ({ useTeamPoints: () => team }));

const people = [
  { name: 'Bilal', role: 'GTM lead', points: 67300, isMe: false },
  { name: 'Asha', role: 'GTM executive', points: 1200, isMe: true },
  { name: 'New Person', role: 'GTM executive', points: 0, isMe: false },
];

describe('GTM team points', () => {
  test('lists every teammate in the server order, marks me and shows the total', () => {
    team = { data: { month: '2026-12', status: 'open', people, totalPoints: 68500 } };
    render(<TeamPointsList month="2026-12" />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('BilalGTM lead67,300 pts');
    expect(within(rows[1]).getByText('Asha (you)')).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent('0 pts');
    expect(screen.getByText('68,500 pts')).toBeInTheDocument();
    expect(screen.getByText(/can still change/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('₹');
  });

  test('shows each level and the sales behind it', () => {
    const sold = [{ ...people[0], level: 'Nitro', sales: 12, salesValue: 458849.4 }, { ...people[1], level: null, sales: 1, salesValue: 9000 }];
    team = { data: { month: '2026-12', status: 'open', people: sold, totalPoints: 68500, totalSales: 13, totalSalesValue: 467849.4 } };
    render(<TeamPointsList month="2026-12" />);
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('BilalNitroGTM lead67,300 pts12 sales · ₹4,58,849');
    expect(rows[1]).toHaveTextContent('1 sale · ₹9,000');
    expect(screen.getByText('13 sales · ₹4,67,849')).toBeInTheDocument();
  });

  test('a closed month does not say the points can change', () => {
    team = { data: { month: '2026-11', status: 'approved', people, totalPoints: 68500 } };
    render(<TeamPointsList month="2026-11" />);
    expect(screen.queryByText(/can still change/)).not.toBeInTheDocument();
  });

  test('loading, error and empty', () => {
    team = { isLoading: true };
    const { rerender } = render(<TeamPointsList month="2026-12" />);
    expect(screen.getByLabelText('Loading team points')).toBeInTheDocument();
    team = { error: { rawData: { message: 'Only the GTM team can see GTM Roav Points' } } };
    rerender(<TeamPointsList month="2026-12" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Only the GTM team');
    team = { data: { month: '2026-12', status: 'open', people: [], totalPoints: 0 } };
    rerender(<TeamPointsList month="2026-12" />);
    expect(screen.getByText('No active GTM members.')).toBeInTheDocument();
  });
});
