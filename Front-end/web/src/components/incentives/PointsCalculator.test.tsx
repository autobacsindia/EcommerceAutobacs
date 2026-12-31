import { act, fireEvent, render, screen, within } from '@testing-library/react';
import PointsCalculator from './PointsCalculator';
import { amountProblem, calculatorQuery, discountSteps, EMPTY_FORM } from '@/lib/pointsCalculator';
import { levelProgress } from '@/lib/incentives';

type Q = { data?: unknown; error?: unknown; isPlaceholderData?: boolean };
let answer: (query: string) => Q;
const asked: string[] = [];
jest.mock('@/hooks/queries/useIncentives', () => ({
  usePointsCalculator: (query: string) => { asked.push(query); return answer(query); },
}));

// Made-up rules on purpose: the screen must show the server's, never its own.
const next = (sales: object) => ({ name: 'Piston', minPoints: 20000, pointsToGo: 6000, sales });
const standing = { points: 14000, ledgerPoints: 14000, slab: 'Crank', ratePerPoint: 0.3, payout: 4200, returnRate: 0, returnFactor: 1, ratingFactor: 1 };
const base = {
  month: '2026-12', includesGst: true, usesDetails: false, calculation: null, after: null,
  current: { ...standing, next: next({ oneOrder: 400000, sameOrders: null }) },
  levels: [
    { name: 'Crank', minPoints: 9000, ratePerPoint: 0.3, pointsToGo: 0, sales: null },
    { name: 'Piston', minPoints: 20000, ratePerPoint: 0.4, pointsToGo: 6000, sales: { oneOrder: 400000, sameOrders: null } },
  ],
  options: {
    gstRate: 0.18, maxAmount: 1e9, discountKeep: [{ maxPercent: 0, keep: 1 }, { maxPercent: 7, keep: 0.7 }, { maxPercent: null, keep: 0.2 }],
    specialSourcingKeep: 0.6, perOrderBonus: 250, perOrderBonusMinValue: 1500, b2bDealerDiscountPercent: 0, priority: [] as object[],
  },
  policy: { rating: { minCount: 4, highAvg: 4.6, highMultiplier: 1.1, lowAvg: 3, lowMultiplier: 0.8 }, returnRateThresholdPercent: 12, returnPenaltyMultiplier: 0.9, returnWindowDays: 21 },
};
const sale = {
  ...base,
  calculation: {
    amount: 118000, includesGst: true, billed: 118000, gst: 18000, valueExGst: 100000, pointsPerRupee: 0.02,
    portions: [{ from: 0, to: 60000, multiplier: 1, points: 1200 }, { from: 60000, to: 100000, multiplier: 1.5, points: 1200 }],
    valuePoints: 2400, discountPercent: 7, discountKeep: 0.7, specialSourcing: false, sourcingKeep: 1, isB2B: false,
    corePoints: 1680, orderBonus: 250, priorityPoints: 0, total: 1930,
  },
  after: { ...standing, points: 15930, payout: 4779, next: { ...next({ oneOrder: 250000, sameOrders: { count: 3, total: 354000 } }), pointsToGo: 4070 } },
};

const type = (text: string) => {
  fireEvent.change(screen.getByLabelText('Sales amount for one order'), { target: { value: text } });
  act(() => { jest.advanceTimersByTime(400); });
};
const lastAsked = () => asked[asked.length - 1];

describe('Points calculator', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    asked.length = 0;
    answer = (q) => ({ data: q.includes('amount=') ? sale : base });
  });
  afterEach(() => jest.useRealTimers());

  test('before anything is typed: my level, what is left, and every level', () => {
    render(<PointsCalculator />);
    expect(screen.getByText(/nothing you type here changes your points/)).toBeInTheDocument();
    expect(screen.getByText('Type an amount to see the points')).toBeInTheDocument();
    expect(screen.getByText('6,000 points to Piston')).toBeInTheDocument();
    expect(screen.getByText(/one more order of ₹4,00,000/)).toHaveTextContent('with 18% GST');
    expect(screen.getByRole('progressbar', { name: 'Progress to Piston' })).toHaveAttribute('aria-valuenow', '45');
    const levels = within(screen.getByRole('region', { name: 'All levels' })).getAllByRole('listitem');
    expect(levels[0]).toHaveTextContent('You are here');
    expect(levels[0]).toHaveTextContent('Reached');
    expect(levels[1]).toHaveTextContent('6,000');
  });

  test('an amount shows the points, every step of the working, and what is left after the sale', () => {
    render(<PointsCalculator />);
    type('₹1,18,000');
    expect(lastAsked()).toBe('amount=118000');
    const result = screen.getByRole('region', { name: 'Points for this sale' });
    for (const text of ['1,930', '₹1,18,000.00', '₹1,00,000.00', '₹0 to ₹60,000', '× 1.5 for a bigger order', 'Discount of 7%', 'You keep 70%', '1,680 pts', '+ 250 pts', '15,930 pts', '₹4,779.00']) {
      expect(result).toHaveTextContent(text);
    }
    const level = screen.getByRole('region', { name: /Your level in/ });
    expect(level).toHaveTextContent('4,070 more points to Piston');
    expect(level).toHaveTextContent('3 more orders like this one (₹3,54,000 in all)');
  });

  test.each([['0', 'above zero'], ['-5', 'above zero'], ['abc', 'numbers only'], ['99999999999', 'up to ₹1,00,00,00,000']])('%s is explained and never sent as an amount', (text, message) => {
    render(<PointsCalculator />);
    type(text);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(lastAsked()).toBe('');
    expect(screen.queryByRole('region', { name: 'Points for this sale' })).toBeNull();
  });

  test('GST switch and optional details go to the server; only choices that matter are offered', () => {
    const { unmount } = render(<PointsCalculator />);
    type('50000');
    fireEvent.click(screen.getByRole('button', { name: 'Before GST' }));
    fireEvent.click(screen.getByRole('button', { name: /Discount and other details/ }));
    expect(screen.queryByText('Business (B2B) customer')).toBeNull();
    expect(screen.queryByLabelText(/Priority product/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Up to 7%/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /sub-dealer/ }));
    act(() => { jest.advanceTimersByTime(400); });
    expect(lastAsked()).toBe('amount=50000&gst=excluded&discount=7&special=1');
    unmount();
    answer = () => ({ data: { ...base, options: { ...base.options, priority: [{ key: 'kit', label: 'Lift kit', b2c: 500, b2b: 300 }] } } });
    render(<PointsCalculator />);
    fireEvent.click(screen.getByRole('button', { name: /Discount and other details/ }));
    expect(screen.getByText('Business (B2B) customer')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Lift kit' })).toBeInTheDocument();
  });

  test('top level, no points yet, and month multipliers', () => {
    answer = () => ({ data: { ...base, current: { ...standing, slab: 'Piston', next: null } } });
    const { unmount } = render(<PointsCalculator />);
    expect(screen.getByText('You are at the top level')).toBeInTheDocument();
    unmount();
    answer = () => ({ data: { ...base, current: { ...standing, points: 0, slab: null, returnFactor: 0.9 } } });
    render(<PointsCalculator />);
    expect(screen.getByText('No level yet')).toBeInTheDocument();
    expect(screen.getByText('returns × 0.9')).toBeInTheDocument();
  });

  test('a failed answer says so', () => {
    answer = () => ({ error: { rawData: { message: 'Only the GTM team can see GTM Roav Points' } } });
    render(<PointsCalculator />);
    expect(screen.getByRole('alert')).toHaveTextContent('Only the GTM team');
  });
});

test('helpers', () => {
  expect(amountProblem('Rs. 1,250.50')).toBeNull();
  expect(amountProblem('')).toBeNull();
  expect(calculatorQuery({ ...EMPTY_FORM, amount: '100', discount: '150' })).toBe('');
  expect(discountSteps(base.options.discountKeep).map((s) => s.percent)).toEqual(['', '7', '8']);
  expect([levelProgress(0, 0, 100), levelProgress(150, 100, 200), levelProgress(500, 100, null)]).toEqual([0, 50, 100]);
});
