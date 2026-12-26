import { createCustomerMoneyApi, customerMoneyPaths } from '../src/api/customerMoney';
import { createOrdersApi } from '../src/api/orders';
import { createPayDeskApi } from '../src/api/payDesk';
import type { Http } from '../src/api/http';
import type { Me, WorkShipsFrom } from '../src/api/types';
import { movePayLine, type CourierPartner } from '../src/lib/couriers';
import { ALL_STATUSES, moneyLine, moneyTone, moneyTotals } from '../src/lib/customerMoney';
import { accessFor } from '../src/lib/roles';
import { cityOf, findCities, shipsFromChoice } from '../src/lib/shipsFrom';

const who = (team: string, isHead: boolean) => accessFor({ role: 'staff', staff: { team, teamLabel: team, isHead, roleLabel: null, canSell: false } } as unknown as Me).allPayments;

test('All payments is the Procurement head’s alone', () => {
  expect([who('procurement', true), who('procurement', false), who('accounts', true), who('operations', true)]).toEqual([true, false, false, false]);
  expect(accessFor({ role: 'admin', staff: null } as unknown as Me).allPayments).toBe(false);
});

describe('all payments', () => {
  test('paths', () => {
    expect(customerMoneyPaths.out({ status: 'all' })).toBe('/payment-requests?scope=all');
    expect(customerMoneyPaths.out({ status: 'to_pay', q: ' PR 4 ', cursor: 'c' })).toBe('/payment-requests?scope=all&status=to_pay&q=PR%204&cursor=c');
    expect(customerMoneyPaths.customers('received', { status: 'paid' })).toBe('/customer-money?view=received&status=paid');
    expect(customerMoneyPaths.file('t', 'f')).toBe('/api/v1/customer-money/transfers/t/files/f');
    expect(Object.values(ALL_STATUSES).map((s) => s[0].value)).toEqual(['all', 'paid', 'all']);
  });
  test('it can only read', () => {
    expect(Object.keys(createCustomerMoneyApi({} as Http)).sort()).toEqual(['customers', 'order', 'paidOut']);
  });
  test('words', () => {
    const day = (s: string) => s;
    const row = { id: 'o', orderNumber: 'A', customer: '', amount: 1, status: 'paid', statusLabel: '', method: 'UPI', reference: 'R1' };
    expect(moneyLine({ ...row, paidAt: 'Mon', confirmedBy: 'X' }, 'received', day)).toBe('Paid Mon · UPI · Ref R1 · Checked by X');
    expect(moneyLine({ ...row, reference: '', items: ['Horn'], at: 'Tue' }, 'refunds', day)).toBe('Horn · Asked Tue · UPI');
    expect([moneyTone('completed'), moneyTone('declined'), moneyTone('refunded'), moneyTone('checking')]).toEqual(['ok', 'bad', 'grey', 'warn']);
    expect(moneyTotals({ orderTotal: 0, extrasPaid: 0, received: 0, refunded: 5, refundInProgress: 0, toCollect: 0 }).map((t) => t[0])).toEqual(['Order total', 'Received', 'Refunded']);
  });
});

describe('ships from', () => {
  const s = (over: Partial<WorkShipsFrom['lines'][number]['places'][number]> = {}, settable = true): WorkShipsFrom => ({
    rev: 2, canConfirm: true, confirmedAt: null, confirmedBy: '', customer: null,
    lines: [{ itemId: 'a', settable, places: [{ own: false, supplierName: 'S', confirmedCity: '', suggestedCity: 'Pune', ...over }] }, { itemId: 'b', settable: true, places: [{ own: true, supplierName: '', confirmedCity: 'Kochi', suggestedCity: 'Kochi' }] }],
  });
  test('starts from the supplier’s city, and sends every open item', () => {
    const c = shipsFromChoice(s(), {});
    expect([c.changed, c.missing]).toEqual([true, true]);
    expect(c.places).toEqual([{ itemId: 'a', city: 'Pune', supplierName: 'S' }, { itemId: 'b', city: 'Kochi', own: true }]);
  });
  test('confirmed and unchanged: nothing to send; a sent item is left out', () => {
    expect(shipsFromChoice(s({ confirmedCity: 'Pune' }), {})).toMatchObject({ changed: false, missing: false });
    expect(shipsFromChoice(s({}, false), {}).places).toHaveLength(1);
    expect(shipsFromChoice(s({ suggestedCity: '' }), {}).places).toHaveLength(1);
  });
  test('a picked city wins over the confirmed one', () => {
    const x = s({ confirmedCity: 'Pune' });
    expect(cityOf({ 'a|S': 'Delhi' }, 'a', x.lines[0].places[0])).toBe('Delhi');
    expect(shipsFromChoice(x, { 'a|S': 'Delhi' }).changed).toBe(true);
  });
  test('finding a city', () => expect(findCities(['New Delhi', 'Delhi', 'Pune'], 'del')).toEqual(['Delhi', 'New Delhi']));
});

test('the requests carry the version that was read', async () => {
  const calls: unknown[][] = [];
  const http = { post: async (...a: unknown[]) => { calls.push(a); return { request: {}, order: {} }; } } as unknown as Http;
  await createPayDeskApi({ http, isWeb: false }).moveToCourier({ id: 'p1', rev: 4 }, 'c1');
  await createOrdersApi(http).confirmShipsFrom('o1', { rev: null, places: [] });
  expect(calls).toEqual([['/payment-requests/p1/courier-partner', { courierPartnerId: 'c1', rev: 4 }], ['/staff/work/orders/o1/ships-from', { rev: null, places: [] }]]);
});

test('a courier with no usable pay details cannot take a payment', () => {
  const p = (payment: object) => ({ payment } as unknown as CourierPartner);
  expect(movePayLine(p({ method: 'none' }))).toBe('');
  expect(movePayLine(p({ method: 'qr', hasQr: false }))).toBe('');
  expect(movePayLine(p({ method: 'qr', hasQr: true }))).toMatch(/QR/);
  expect(movePayLine(p({ method: 'upi', upiId: 'a@b' }))).toBe('UPI · a@b');
});
