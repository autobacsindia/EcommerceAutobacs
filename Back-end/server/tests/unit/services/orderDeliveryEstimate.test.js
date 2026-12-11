/**
 * Delivery estimate in the customer emails (pilot order #C969B00F review, 2026-12-11).
 *
 *  - orderDeliveryEstimate(order): the same estimate the order page shows (courier date
 *    once shipped, else the window from the day the order was placed), timed by the ONE
 *    estimator (deliveryEstimates) — and null, so no line is printed, when the PIN is
 *    missing/invalid, the order is delivered, or any item cannot be timed.
 *  - deliveryEstimateText: the order page's words and dates (IST, never a Sunday).
 *  - the order-confirmed and shipped emails print the line only when there is one.
 */
import { jest } from '@jest/globals';

const mockFindInputs = jest.fn();
jest.unstable_mockModule('../../../repositories/productRepository.js', () => ({
  default: { findDeliveryEstimateInputs: mockFindInputs },
}));
jest.unstable_mockModule('../../../services/deliveryFeeService.js', () => ({
  getCategoryIndex: jest.fn().mockResolvedValue(new Map()),
  default: {},
}));

const { orderDeliveryEstimate } = await import('../../../services/deliveryEstimateService.js');
const { deliveryEstimateText } = await import('../../../utils/deliveryEstimateText.js');
const { orderConfirmationEmail, orderStatusEmail } = await import('../../../utils/emailTemplates.js');

const P1 = '64b7f0c2a1b2c3d4e5f60001';
const P2 = '64b7f0c2a1b2c3d4e5f60002';
// Fri 11 Dec 2026, 10:00 IST.
const PAID = new Date('2026-12-11T04:30:00Z');

const order = (over = {}) => ({
  _id: '64b7f0c2a1b2c3d4e5f60718',
  status: 'processing',
  paidAt: PAID,
  createdAt: PAID,
  items: [{ _id: 'a', product: P1, name: 'Wiper Blade', price: 899, quantity: 1 }],
  shippingAddress: { fullName: 'Asha Rao', addressLine1: '1 Test St', city: 'Kochi', state: 'KL', postalCode: '682001' },
  subtotal: 899, shippingCost: 0, totalAmount: 899,
  shipments: [],
  ...over,
});

const small = { _id: P1, shippingClass: 'small', categories: [] };
const large = { _id: P2, shippingClass: 'large', categories: [] };

beforeEach(() => { mockFindInputs.mockReset(); });

describe('orderDeliveryEstimate', () => {
  it('a placed order with a PIN → the general window from the day it was placed', async () => {
    mockFindInputs.mockResolvedValue([small]);
    const e = await orderDeliveryEstimate(order());
    expect(e).toEqual({ kind: 'window', from: PAID.toISOString(), minDays: 7, maxDays: 10, heavy: false });
  });

  it('one heavy item sets the pace for the whole order', async () => {
    mockFindInputs.mockResolvedValue([small, large]);
    const e = await orderDeliveryEstimate(order({
      items: [{ product: P1, quantity: 1 }, { product: { _id: P2, name: 'Tyre' }, quantity: 1 }],
    }));
    expect(e).toMatchObject({ kind: 'window', minDays: 10, maxDays: 15, heavy: true });
  });

  it.each([
    ['no address', { shippingAddress: undefined }],
    ['no PIN', { shippingAddress: { city: 'Kochi' } }],
    ['a PIN that is not 6 digits', { shippingAddress: { postalCode: '6820' } }],
    ['a PIN starting with 0', { shippingAddress: { postalCode: '012345' } }],
  ])('%s → null (no date shown), and the catalogue is not even asked', async (_label, over) => {
    expect(await orderDeliveryEstimate(order(over))).toBeNull();
    expect(mockFindInputs).not.toHaveBeenCalled();
  });

  it('an item we cannot time (removed / unpublished product) → null, never a guessed "general"', async () => {
    mockFindInputs.mockResolvedValue([small]); // P2 missing
    const e = await orderDeliveryEstimate(order({ items: [{ product: P1 }, { product: P2 }] }));
    expect(e).toBeNull();
  });

  it('an order with no items → null', async () => {
    expect(await orderDeliveryEstimate(order({ items: [] }))).toBeNull();
  });

  it('an unpaid / cancelled order → null (the order page shows no estimate either)', async () => {
    mockFindInputs.mockResolvedValue([small]);
    expect(await orderDeliveryEstimate(order({ status: 'pending' }))).toBeNull();
    expect(await orderDeliveryEstimate(order({ status: 'cancelled' }))).toBeNull();
  });

  it('a delivered order → null', async () => {
    mockFindInputs.mockResolvedValue([small]);
    expect(await orderDeliveryEstimate(order({ status: 'delivered', deliveredAt: new Date() }))).toBeNull();
  });

  it('a parcel on its way with the courier\'s date → that date, no catalogue lookup', async () => {
    const e = await orderDeliveryEstimate(order({
      status: 'shipped',
      shipments: [{ _id: 's1', status: 'shipped', shippedAt: new Date('2026-12-13T06:00:00Z'), eta: { day: '2026-12-18' }, lines: [] }],
    }));
    expect(e).toEqual({ kind: 'courier', day: '2026-12-18' });
    expect(mockFindInputs).not.toHaveBeenCalled();
  });

  it('a catalogue failure → null, never throws (an email must still go out)', async () => {
    mockFindInputs.mockRejectedValue(new Error('db down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(orderDeliveryEstimate(order())).resolves.toBeNull();
    warn.mockRestore();
  });
});

describe('deliveryEstimateText', () => {
  it('window → "Expected delivery: <from> – <to>", India days', () => {
    // Placed Fri 11 Dec: +7 = Fri 18 Dec, +10 = Mon 21 Dec.
    expect(deliveryEstimateText({ kind: 'window', from: PAID.toISOString(), minDays: 7, maxDays: 10 }))
      .toBe('Expected delivery: Fri 18 Dec – Mon 21 Dec');
  });

  it('a day that lands on Sunday moves to Monday (couriers do not deliver then)', () => {
    // +2 = Sun 13 Dec → Mon 14 Dec.
    expect(deliveryEstimateText({ kind: 'window', from: PAID.toISOString(), minDays: 2, maxDays: 2 }))
      .toBe('Expected delivery: Mon 14 Dec – Mon 14 Dec');
  });

  it('counts from the India day: 11:30 pm IST on the 10th is still the 10th', () => {
    // 23:30 IST, Thu 10 Dec: +7 = Thu 17 Dec, +9 = Sat 19 Dec (from the 11th it would be Sun → Mon 21).
    const lateNight = new Date('2026-12-10T18:00:00Z').toISOString();
    expect(deliveryEstimateText({ kind: 'window', from: lateNight, minDays: 7, maxDays: 9 }))
      .toBe('Expected delivery: Thu 17 Dec – Sat 19 Dec');
  });

  it('courier date → "Expected by Fri 18 Dec"', () => {
    expect(deliveryEstimateText({ kind: 'courier', day: '2026-12-18' })).toBe('Expected by Fri 18 Dec');
  });

  it.each([
    [null], [undefined], [{ kind: 'courier', day: 'soon' }], [{ kind: 'window', from: 'not a date', minDays: 7, maxDays: 10 }],
    [{ kind: 'window', from: PAID.toISOString(), minDays: 10, maxDays: 7 }], [{ kind: 'other' }],
  ])('unknown / malformed %p → null, never "Invalid Date"', (e) => {
    expect(deliveryEstimateText(e)).toBeNull();
  });
});

describe('emails', () => {
  const company = { name: 'Autobacs India' };
  const win = { kind: 'window', from: PAID.toISOString(), minDays: 7, maxDays: 10, heavy: false };

  it('order-confirmed email prints the estimate line (text + html)', () => {
    const { text, html } = orderConfirmationEmail({ order: order(), company, deliveryEstimate: win });
    expect(text).toContain('Expected delivery: Fri 18 Dec – Mon 21 Dec');
    expect(html).toContain('Expected delivery: Fri 18 Dec – Mon 21 Dec');
  });

  it('order-confirmed email with no estimate prints no date line at all', () => {
    const { text, html } = orderConfirmationEmail({ order: order(), company, deliveryEstimate: null });
    for (const out of [text, html]) {
      expect(out).not.toMatch(/Expected (delivery|by)/);
      expect(out).not.toMatch(/Invalid Date|undefined|NaN/);
    }
  });

  it('shipped email prints the courier date; other status emails never do', () => {
    const shipped = order({ status: 'shipped', trackingNumber: 'D123', carrier: 'DTDC' });
    const { text, html } = orderStatusEmail({ order: shipped, status: 'shipped', company, deliveryEstimate: { kind: 'courier', day: '2026-12-18' } });
    expect(text).toContain('Expected by Fri 18 Dec');
    expect(html).toContain('Expected by Fri 18 Dec');

    const delivered = orderStatusEmail({ order: order({ status: 'delivered' }), status: 'delivered', company, deliveryEstimate: { kind: 'courier', day: '2026-12-18' } });
    expect(delivered.text).not.toContain('Expected by');
  });

  it('shipped email with no estimate prints no date line', () => {
    const { text, html } = orderStatusEmail({ order: order({ status: 'shipped' }), status: 'shipped', company });
    for (const out of [text, html]) expect(out).not.toMatch(/Expected (delivery|by)|Invalid Date/);
  });
});
