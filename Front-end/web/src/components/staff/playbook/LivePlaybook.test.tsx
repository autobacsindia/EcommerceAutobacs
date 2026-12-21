import { render, screen } from '@testing-library/react';
import { DailyTargets, PointsRules } from './LivePlaybook';

type Q = { data?: unknown; isError?: boolean; error?: unknown };
let day: Q = {};
let month: Q = {};
jest.mock('@tanstack/react-query', () => ({ ...jest.requireActual('@tanstack/react-query'), useQuery: () => day }));
jest.mock('@/hooks/queries/useIncentives', () => ({ useMyIncentives: () => month }));

const policy = {
  rating: { minCount: 4, highAvg: 4.6, highMultiplier: 1.07, lowAvg: 3.2, lowMultiplier: 0.8 },
  returnRateThresholdPercent: 12, returnPenaltyMultiplier: 0.9, perOrderBonus: 250, perOrderBonusMinValue: 1500,
  discountKeep: [{ maxPercent: 0, keep: 1 }, { maxPercent: 5, keep: 0.85 }, { maxPercent: 10, keep: 0.6 }, { maxPercent: null, keep: 0.4 }],
  returnWindowDays: 21,
};

describe('live parts of the Sales playbook', () => {
  test('the targets are the ones the admin set', () => {
    day = { data: { target: 35, takenTarget: 12 } };
    render(<DailyTargets />);
    expect(screen.getByText('35').closest('li')).toHaveTextContent('35 follow-ups a day');
    expect(screen.getByText('12').closest('li')).toHaveTextContent('12 new leads a day');
  });

  test('the points rules are the live ones, not the defaults', () => {
    month = { data: { policy, slabs: [{ name: 'Crank', minPoints: 9000, ratePerPoint: 0.3 }] } };
    const { container } = render(<PointsRules />);
    for (const text of [
      '₹1,500.00', '250 bonus points', 'No discount: 100% of the points', 'Up to 5% discount: 85% of the points',
      'Up to 10% discount: 60% of the points', 'Above 10% discount: 40% of the points', 'within 21 days', 'more than 12%',
      'multiplied by 0.9', '4 or more customer ratings', '9,000 points',
    ]) expect(container).toHaveTextContent(text);
  });

  test('an older API without the new fields still shows the rest', () => {
    month = { data: { policy: { ...policy, discountKeep: undefined, returnWindowDays: undefined }, slabs: [] } };
    const { container } = render(<PointsRules />);
    expect(container).toHaveTextContent('250 bonus points');
    expect(container).not.toHaveTextContent('undefined');
  });

  test('loading and errors say so', () => {
    day = {}; month = {};
    const { unmount } = render(<><DailyTargets /><PointsRules /></>);
    expect(screen.getByLabelText('Loading daily target')).toBeInTheDocument();
    expect(screen.getByLabelText('Loading points rules')).toBeInTheDocument();
    unmount();
    day = { isError: true }; month = { error: new Error('x') };
    render(<><DailyTargets /><PointsRules /></>);
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });
});
