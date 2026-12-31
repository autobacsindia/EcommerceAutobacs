/**
 * Roav Points calculator (services/incentives/calculator.js), pure part: it must give
 * what the order function gives, around every boundary and for any rule version.
 */
import { INCENTIVE_DEFAULT_RULES as RULES } from '../config/incentiveDefaults.js';
import { computeOrderPoints, monthResult } from '../services/incentives/pointsMath.js';
import { estimateOrder, parseCalculatorQuery, smallest, MAX_AMOUNT } from '../services/incentives/calculator.js';

const CHANGED = {
  ...structuredClone(RULES), basePointsPerRupee: 0.03, gstRate: 0.28, perOrderBonus: 350, perOrderBonusMinValue: 5000,
  brackets: [{ upTo: 90000, multiplier: 1 }, { upTo: null, multiplier: 1.5 }],
  discountKeep: [{ maxPercent: 0, keep: 1 }, { maxPercent: 7, keep: 0.7 }, { maxPercent: null, keep: 0.2 }],
  specialSourcingKeep: 0.5, b2bDealerDiscountPercent: 12,
};
const pointsOf = (rows) => rows.components.reduce((a, c) => a + c.centi, 0) / 100;
const estimate = (query, rules = RULES) => pointsOf(estimateOrder(parseCalculatorQuery(query, rules), rules));
/** The same sale as a real order row: undiscounted price on the line, seller's discount at order level. */
const asOrder = (exGst, discount, rules, extra = {}) => {
  const billed = exGst * (1 + rules.gstRate);
  const list = billed / (1 - discount / 100);
  return pointsOf(computeOrderPoints({
    lines: [{ id: 'x', quantity: 1, price: list }], orderDiscount: list - billed, orderTax: billed - exGst, ...extra,
  }, rules));
};

describe.each([['the approved rules', RULES], ['a changed rule version', CHANGED]])('equals computeOrderPoints under %s', (_n, rules) => {
  const edges = [rules.perOrderBonusMinValue, ...rules.brackets.map((b) => b.upTo).filter(Boolean)];
  const amounts = [1, ...edges.flatMap((e) => [e - 1, e, e + 1]), 154085, 5000000];
  const limits = rules.discountKeep.map((t) => t.maxPercent).filter(Boolean);
  const discounts = [0, ...limits.flatMap((l) => [l - 0.5, l, l + 0.5]), 50];

  test.each(discounts)('at %s%% discount, for every amount around a boundary', (discount) => {
    for (const amount of amounts) {
      const q = { amount: String(amount), gst: 'excluded', discount: String(discount) };
      expect(estimate(q, rules)).toBeCloseTo(asOrder(amount, discount, rules), 1);
      expect(estimate({ ...q, special: '1' }, rules)).toBeCloseTo(asOrder(amount, discount, rules, { specialSourcing: true }), 1);
    }
  });

  test('each boundary itself lands on the right side', () => {
    const keepAt = (d) => estimateOrder(parseCalculatorQuery({ amount: '100000', discount: String(d) }, rules), rules).snapshot.discountKeep;
    rules.discountKeep.forEach((t, i) => {
      if (t.maxPercent == null) return;
      expect(keepAt(t.maxPercent)).toBe(t.keep);
      expect(keepAt(t.maxPercent + 0.1)).toBe(rules.discountKeep[i + 1].keep);
    });
    const bonus = (amount) => estimateOrder(parseCalculatorQuery({ amount: String(amount), gst: 'excluded' }, rules), rules)
      .components.some((c) => c.component === 'order');
    expect(bonus(rules.perOrderBonusMinValue)).toBe(true);
    expect(bonus(rules.perOrderBonusMinValue - 1)).toBe(false);
  });

  test('B2B measures the discount from the dealer price, as a real B2B order does', () => {
    const billed = 100000;
    const website = billed / (1 - (rules.b2bDealerDiscountPercent || 0) / 100);
    const real = pointsOf(computeOrderPoints({ lines: [{ id: 'x', quantity: 1, price: billed, listPrice: website }], isB2B: true }, rules));
    expect(estimate({ amount: '100000', b2b: '1' }, rules)).toBe(real);
  });
});

test('the owner’s worked example', () => {
  expect(estimate({ amount: '181820' })).toBeCloseTo(3220.06, 1);
  expect(estimate({ amount: '181820', discount: '5' })).toBeCloseTo(2767.05, 1);
  expect(estimate({ amount: '181820', discount: '10' })).toBeCloseTo(2012.04, 1);
  expect(estimate({ amount: '181820', discount: '11' })).toBeCloseTo(1408.02, 1);
  expect(estimate({ amount: '181820', gst: 'excluded' })).toBeCloseTo(3786.84, 1);
});

test('priority products: offered only when the admin picked products; points are per unit and by buyer', () => {
  expect(() => parseCalculatorQuery({ amount: '1000', priority: 'f150-kit' }, RULES)).toThrow(/not in the current rules/);
  const rules = { ...RULES, priorityProducts: [{ key: 'kit', label: 'Kit', productIds: ['a'.repeat(24)], b2c: 500, b2b: 300 }] };
  const base = estimate({ amount: '100000' }, rules);
  expect(estimate({ amount: '100000', priority: 'kit', quantity: '3' }, rules) - base).toBeCloseTo(1500, 1);
  expect(estimate({ amount: '100000', priority: 'kit', quantity: '3', b2b: '1' }, rules) - base).toBeCloseTo(900, 1);
});

test.each([
  ['0', /above zero/], ['-5', /above zero/], ['0.001', /above zero/], ['abc', /as a number/], ['1e5', /as a number/],
  ['Infinity', /as a number/], [String(MAX_AMOUNT + 1), /100 crore/],
])('amount %s is refused in plain words', (amount, message) => {
  expect(() => parseCalculatorQuery({ amount }, RULES)).toThrow(message);
});
test('other invalid input is refused; an empty amount is allowed', () => {
  for (const q of [{ discount: '-1' }, { discount: '100' }, { discount: 'x' }, { gst: 'maybe' }, { b2b: 'x' }]) {
    expect(() => parseCalculatorQuery({ amount: '10', ...q }, RULES)).toThrow();
  }
  expect(() => parseCalculatorQuery({ amount: ['5', '6'] }, RULES)).toThrow(/as a number/);
  expect(parseCalculatorQuery({ amount: ' ' }, RULES).amount).toBeNull();
});

test('smallest: the exact turning point, and null when there is none', () => {
  for (const at of [1, 2, 3, 64, 65, 999]) expect(smallest((n) => n >= at, 1000)).toBe(at);
  expect(smallest(() => false, 1000)).toBeNull();
});

test('the sales found for a level reach it, and one rupee less does not', () => {
  const input = parseCalculatorQuery({}, RULES);
  const final = (amount) => {
    const o = estimateOrder(input, RULES, amount);
    return monthResult({ centi: o.centi, flatCenti: o.flatCenti, orders: 1, returnedOrders: 0, ratingCount: 0, ratingAvg: null }, RULES).finalPoints;
  };
  for (const { minPoints } of RULES.slabs) {
    const amount = smallest((a) => final(a) >= minPoints, 1e11);
    expect(final(amount)).toBeGreaterThanOrEqual(minPoints);
    expect(final(amount - 1)).toBeLessThan(minPoints);
  }
});
