import { correctable, createImportsApi, importable, importFile, moveFields, needsMode } from '../src/api/imports';
import { duePaths } from '../src/api/dues';
import { batchFields, batchKeyFor, batchProblem, createPayReportsApi, rateOf, sumRupees, type BatchInput } from '../src/api/payReports';
import { billPaths } from '../src/api/supplierBills';
import { ledgerFile } from '../src/api/supplierLedger';

const NOW = Date.parse('2026-12-29T10:00:00Z');
const input: BatchInput = {
  ids: ['a', 'b'], total: 0.3, method: 'bank', reference: ' U1 ', transactionAt: '2026-12-29T09:00:00.000Z', slipToken: 'tok', check: { kind: 'matched', amount: 0.3 }, proofReason: '', proof: [],
};

describe('many payments, one transfer', () => {
  test('the fields RV web sends; a typed reason only when the screenshot could not settle it', () => {
    expect(Object.fromEntries(batchFields(input, 'k'))).toEqual({ ids: '["a","b"]', batchKey: 'k', expectedTotal: '0.3', method: 'bank', reference: 'U1', transactionAt: '2026-12-29T09:00:00.000Z', slipRead: 'tok' });
    expect(Object.fromEntries(batchFields({ ...input, check: { kind: 'reason', why: '' }, proofReason: ' paid in cash ' }, 'k')).proofReason).toBe('paid in cash');
  });
  test('added in paise', () => expect(sumRupees([0.1, 0.2])).toBe(0.3));
  test('the same ticks keep their key on a retry; other ticks get a new one', () => {
    let n = 0;
    const make = () => `k${++n}`;
    const first = batchKeyFor(null, ['a', 'b'], make);
    expect(batchKeyFor(first, ['a', 'b'], make)).toBe(first);
    expect(batchKeyFor(first, ['a'], make).key).toBe('k2');
  });
  test('refused before sending: nothing ticked, too many, a future time, a screenshot of another amount, no reason', () => {
    expect(batchProblem(input, NOW)).toBe('');
    expect(batchProblem({ ...input, ids: [] }, NOW)).toMatch(/Tick/);
    expect(batchProblem({ ...input, ids: Array.from({ length: 51 }, String) }, NOW)).toMatch(/at most 50/);
    expect(batchProblem({ ...input, transactionAt: '2026-12-30T09:00:00Z' }, NOW)).toMatch(/future/);
    expect(batchProblem({ ...input, check: { kind: 'mismatch', amount: 5 }, proofReason: 'sure it is right' }, NOW)).toMatch(/does not match/);
    expect(batchProblem({ ...input, check: { kind: 'reason', why: '' } }, NOW)).toMatch(/sure/);
  });
});

test('the fuel rate is a plain amount', () => {
  expect(rateOf('4.5')).toBe(4.5);
  expect(rateOf('0')).toBeNull();
  expect(rateOf('abc')).toBeNull();
});

describe('imports', () => {
  test('air or sea is asked from Departed on, and sent only then', () => {
    expect(needsMode({ mode: '' }, 'export_clearance')).toBe(false);
    expect(needsMode({ mode: '' }, 'departed')).toBe(true);
    expect(moveFields({ rev: 3, mode: '' }, 'departed', 'n', 'sea')).toEqual([['stage', 'departed'], ['rev', '3'], ['note', 'n'], ['mode', 'sea']]);
    expect(moveFields({ rev: 3, mode: 'air' }, 'in_transit', '', 'sea')).toEqual([['stage', 'in_transit'], ['rev', '3']]);
  });
  test('an order’s own parcel decides Dispatched and Delivered', () => {
    expect(correctable({ stage: 'customs', followsOrder: true }).map((x) => x.value)).not.toContain('dispatched');
    expect(correctable({ stage: 'customs', followsOrder: false }).map((x) => x.value)).toContain('delivered');
  });
  test('only a live supplier or procurement payment can be tracked', () => {
    expect(importable({ kind: 'supplier', status: 'paid' })).toBe(true);
    expect(importable({ kind: 'expense', team: 'procurement', status: 'submitted' })).toBe(true);
    expect(importable({ kind: 'expense', team: 'hr', status: 'paid' })).toBe(false);
    expect(importable({ kind: 'supplier', status: 'declined' })).toBe(false);
    expect(importable({ kind: 'supplier', status: 'paid', viewOnly: true })).toBe(false);
  });
});

test('the endpoints, with the version on every import change', async () => {
  const calls: string[] = [];
  const log = (m: string) => async (p: string, b?: unknown) => { calls.push(`${m} ${p}${b && !(b instanceof FormData) ? ` ${JSON.stringify(b)}` : ''}`); return {}; };
  const http = { get: log('GET'), post: log('POST'), put: log('PUT'), upload: log('UPLOAD') } as never;
  const pay = createPayReportsApi({ http, isWeb: false });
  await pay.groups('suppliers', { q: '', method: 'bank', sort: '' });
  await pay.group('suppliers', 'g');
  await pay.groups('couriers', { q: 'x' });
  await pay.group('couriers', 'c');
  await pay.payBatch([], []);
  await pay.setFuelRate(5);
  const imp = createImportsApi({ http, isWeb: false });
  await imp.start('pr1', { mode: '', trackingNumber: '', carrier: '' });
  await imp.move('i', [], []);
  await imp.correct({ id: 'i', rev: 2 }, 'customs', 'why');
  await imp.update({ id: 'i', rev: 2 }, { mode: 'air', trackingNumber: 'T', carrier: '' });
  expect(calls).toEqual([
    'GET /payment-requests/to-pay/suppliers?method=bank', 'GET /payment-requests/to-pay/suppliers/g', 'GET /courier-partners/to-pay', 'GET /courier-partners/to-pay/c', 'UPLOAD /payment-requests/pay-batch', 'PUT /payment-requests/reimbursements/settings {"fuelRatePerKm":5}',
    'POST /import-shipments {"requestId":"pr1","mode":"","trackingNumber":"","carrier":""}', 'UPLOAD /import-shipments/i/stage', 'POST /import-shipments/i/correct {"stage":"customs","reason":"why","rev":2}',
    'PUT /import-shipments/i {"mode":"air","trackingNumber":"T","carrier":"","rev":2}',
  ]);
});

test('every saved paper is asked for on the API host, under /api/v1', () => {
  const paths = [billPaths.file('b', 'f'), duePaths.file('d', 'f'), ledgerFile('e', 'f'), importFile('i', 'f')];
  expect(paths).toEqual(['/api/v1/supplier-bills/b/files/f', '/api/v1/subscription-dues/d/files/f', '/api/v1/suppliers/credit/e/files/f', '/api/v1/import-shipments/i/files/f']);
});
