import { createQueuesApi, queuePaths, type PayLaterState, type SalesTypeInfo } from '../src/api/queues';
import type { Http } from '../src/api/http';
import { BLANK_BUYER, checkLine, isTypeView, linkBlockedText, noteReady, PAY_LATER_TABS, payLaterLine, payLaterTone, tabOf, typeChangeBody, typeChangeProblem } from '../src/lib/shipBeforePay';

const buyer = { legalName: ' Demo Spares ', gstin: '32abcde1234f1z5', addressLine1: 'MG Road', city: 'Kochi', postalCode: '682001' };
const info = (check: SalesTypeInfo['check']): SalesTypeInfo => ({ type: 'b2b', label: 'B2B', reason: '', company: null, check });
const p = (over: Partial<PayLaterState> = {}): PayLaterState => ({ label: 'x', due: true, approvedAt: '', approvedBy: '', reason: '', dispatchedAt: null, dueAt: null, overdueDays: 0, payUrl: null, linkBlocked: null, reminders: 0, ...over });

test('an unknown tab opens what needs approving', () => {
  expect([tabOf('b2b_unpaid'), tabOf(undefined), tabOf('zzz')]).toEqual(['b2b_unpaid', 'check', 'check']);
  expect(PAY_LATER_TABS.filter((t) => isTypeView(t.value)).map((t) => t.value)).toEqual(['check', 'b2b_unpaid', 'approved']);
});

test('a note needs three letters', () => expect([noteReady('  ok '), noteReady('okay')]).toEqual([false, true]));

describe('changing the type', () => {
  test('to B2B needs the whole company; to B2C only the reason', () => {
    expect(typeChangeProblem('b2c', 'personal use', BLANK_BUYER)).toBe('');
    expect(typeChangeProblem('b2c', ' ', BLANK_BUYER)).toMatch(/why/);
    expect(typeChangeProblem('b2b', 'dealer', buyer)).toBe('');
    expect(typeChangeProblem('b2b', 'dealer', { ...buyer, gstin: '32ABC' })).toMatch(/GSTIN/);
    expect(typeChangeProblem('b2b', 'dealer', { ...buyer, postalCode: '68200' })).toMatch(/PIN/);
    expect(typeChangeProblem('b2b', 'dealer', { ...buyer, city: ' ' })).toMatch(/city/);
  });
  test('the body: company only for B2B, and never an amount', () => {
    expect(typeChangeBody('b2b', ' dealer ', buyer)).toEqual({ to: 'b2b', reason: 'dealer', buyer: { legalName: 'Demo Spares', gstin: '32ABCDE1234F1Z5', billingAddress: { addressLine1: 'MG Road', city: 'Kochi', postalCode: '682001' } } });
    expect(typeChangeBody('b2c', 'x', buyer)).toEqual({ to: 'b2c', reason: 'x' });
  });
});

test('where the check stands', () => {
  const at = () => '1 Dec';
  expect(checkLine(info(null), at)).toBeNull();
  expect(checkLine(info({ status: 'pending' }), at)).toBe('Waiting for accounts to approve B2B.');
  expect(checkLine(info({ status: 'approved', role: 'admin', at: 'x', note: 'ok' }), at)).toBe('B2B approved by the admin on 1 Dec: “ok”');
  expect(checkLine(info({ status: 'approved', byName: 'A', changes: [{ fromLabel: 'B2C', toLabel: 'B2B', at: null, reason: 'r' }] }), at)).toBe('First approved by A');
});

test('what is owed on a shipped order', () => {
  const day = () => '5 Jan';
  expect(payLaterLine(p({ due: false }), day)).toBeNull();
  expect(payLaterLine(p(), day)).toBe('The due date starts when the parcel is sent.');
  expect(payLaterLine(p({ dueAt: 'x', overdueDays: 1, reminders: 2 }), day)).toBe('Pay by 5 Jan, 1 day late. Reminded 2 times.');
  expect([payLaterTone('Overdue 3 days'), payLaterTone('Paid'), payLaterTone('Closed'), payLaterTone('Shipped – payment due')]).toEqual(['bad', 'ok', 'grey', 'warn']);
  expect(linkBlockedText(null)).toBeNull();
  expect(linkBlockedText('part_cancelled')).toMatch(/cancelled/);
});

test('the requests send the reason and nothing about money', async () => {
  const calls: unknown[][] = [];
  const api = createQueuesApi({ post: async (...a: unknown[]) => { calls.push(a); } } as unknown as Http);
  await api.approvePayLater('o1', ' Regular ');
  await api.approveSalesType('o1', ' Checked ');
  await api.changeSalesType('o1', typeChangeBody('b2c', 'x', BLANK_BUYER));
  expect(calls).toEqual([
    ['/staff/orders/o1/pay-later', { reason: 'Regular' }],
    ['/staff/orders/o1/sales-type-check', { note: 'Checked' }],
    ['/staff/orders/o1/sales-type-change', { to: 'b2c', reason: 'x' }],
  ]);
  expect(queuePaths.salesTypes('b2b_unpaid', 'c')).toBe('/staff/sales-type-checks?view=b2b_unpaid&cursor=c');
});
