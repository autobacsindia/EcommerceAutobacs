import { orderListPath } from '../src/api/orders';
import { detailKind, itemCount, paymentChip, stageTone } from '../src/lib/orders';
import { addressLine, dialable, rupees, statusLabel, whatsappNumber } from '../src/lib/format';
import { formatWhen } from '../src/lib/dates';

test('order list paths: the panel endpoints, cursor + search, never an offset', () => {
  expect(orderListPath('mine')).toBe('/staff/sales/orders');
  expect(orderListPath('on_hold')).toBe('/staff/sales/orders?view=on_hold');
  expect(orderListPath('processing', { cursor: 'c1' })).toBe('/staff/orders/paid?stage=processing&cursor=c1');
  expect(orderListPath('delivered', { q: ' AB-1 ' })).toBe('/staff/orders/paid?stage=delivered&q=AB-1');
  expect(orderListPath('mine', { q: '   ' })).toBe('/staff/sales/orders');
  for (const l of ['mine', 'on_hold', 'processing', 'delivered'] as const) {
    expect(orderListPath(l, { cursor: 'x' })).not.toMatch(/skip|offset|page=/);
  }
});

test('which read opens an order', () => {
  expect(detailKind('processing')).toBe('work');
  expect(detailKind('delivered')).toBe('work');
  expect(detailKind('mine')).toBe('sales');
  expect(detailKind('on_hold')).toBe('sales');
});

test('payment chip: bank transfer waiting wins; unknown = not paid yet', () => {
  expect(paymentChip({ paymentStatus: 'paid' })).toEqual({ label: 'Paid', tone: 'ok' });
  expect(paymentChip({ paymentStatus: 'paid', bankTransferPending: true }).label).toBe('Bank transfer to check');
  expect(paymentChip({ paymentStatus: 'pending' })).toEqual({ label: 'Not paid yet', tone: 'warn' });
  expect(paymentChip({ paymentStatus: 'expired' }).tone).toBe('bad');
  expect(paymentChip({ paymentStatus: 'refunded' }).label).toBe('Refunded');
});

test('stage colours', () => {
  expect(stageTone('delivered')).toBe('ok');
  expect(stageTone('accounts_approval')).toBe('warn');
  expect(stageTone('cancelled')).toBe('bad');
  expect(stageTone(null)).toBe('grey');
});

test('money is printed as the server sent it, never recomputed', () => {
  expect(rupees(18400)).toBe('₹18,400');
  expect(rupees(125000)).toBe('₹1,25,000');
  expect(rupees(1999.5)).toBe('₹1,999.5');
  expect(rupees(0)).toBe('₹0');
  expect(rupees(null)).toBe('—');
  expect(rupees(Number.NaN)).toBe('—');
  expect(itemCount([{ quantity: 2 }, { quantity: 1 }])).toBe('3 items');
  expect(itemCount([{ quantity: 1 }])).toBe('1 item');
});

test('phones and addresses', () => {
  expect(dialable(' +91 98000 00001 ')).toBe('+919800000001');
  expect(dialable('12')).toBe('');
  expect(dialable(null)).toBe('');
  expect(whatsappNumber('98000 00001')).toBe('919800000001');
  expect(whatsappNumber('+91 98000 00001')).toBe('919800000001');
  expect(whatsappNumber('')).toBe('');
  expect(addressLine({ houseNumber: '12', addressLine1: 'Marine Drive', city: 'Kochi', postalCode: '682001', landmark: ' ' })).toBe('12, Marine Drive, Kochi, 682001');
  expect(addressLine(null)).toBe('');
  expect(statusLabel('awaiting_payment')).toBe('Awaiting payment');
  expect(statusLabel('on_the_way')).toBe('On the way');
});

test('formatWhen is India time', () => {
  const now = new Date('2026-12-01T06:00:00Z');
  expect(formatWhen('2026-12-01T10:30:00Z', now)).toBe('Today, 4:00 pm');
  expect(formatWhen('2026-11-28T03:30:00Z', now)).toBe('28 Nov, 9:00 am');
  expect(formatWhen('2026-11-30T19:00:00Z', now)).toBe('Today, 12:30 am'); // 1 Dec in India
  expect(formatWhen(null, now)).toBe('—');
  expect(formatWhen('not a date', now)).toBe('—');
});
