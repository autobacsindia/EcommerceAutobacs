import { createBankTransfersApi, rowsProblem, transferBody, transferDraft, transferProblem } from '../src/api/bankTransfers';
import { createPayDeskApi } from '../src/api/payDesk';
import { manualDraft, manualFields, manualProblem, type ManualDraft } from '../src/lib/manualPayment';

const NOW = Date.parse('2026-12-29T10:00:00Z');
const AT = '2026-12-29T09:00:00.000Z';
const d = (over: Partial<ManualDraft> = {}): ManualDraft => ({ ...manualDraft(AT), amount: '12,500', reference: ' UTR9 ', category: 'rent', payeeName: ' Om ', note: 'paid by NEFT', ...over });
const obj = (f: [string, string][]) => Object.fromEntries(f);

describe('add a payment already made: the fields RV web sends', () => {
  test('to a typed name', () => {
    expect(obj(manualFields(d(), 'tok', 'cid'))).toEqual({
      clientId: 'cid', team: 'operations', category: 'rent', amount: '12500', method: 'bank', reference: 'UTR9', transactionAt: AT, payee: '{"name":"Om"}', paidFrom: '', paidBy: '', description: 'paid by NEFT', slipRead: 'tok',
    });
  });
  test('to a saved supplier, for an order and a related payment', () => {
    const f = obj(manualFields(d({ supplier: { id: 's1', name: 'Om Auto' }, order: { id: 'o1', number: '#1' }, related: ' PR-0412 ' }), '', 'cid'));
    expect(f).toMatchObject({ supplierId: 's1', orderId: 'o1', relatedPayment: 'PR-0412' });
    expect(f).not.toHaveProperty('payee');
    expect(f).not.toHaveProperty('slipRead');
  });
  test('to a courier partner: no category; only for the teams that pay couriers', () => {
    const f = obj(manualFields(d({ toCourier: true, courier: { id: 'c1', name: 'Fast' } }), '', 'cid'));
    expect(f.courierPartnerId).toBe('c1');
    expect(f).not.toHaveProperty('category');
    expect(obj(manualFields(d({ team: 'hr', toCourier: true, courier: { id: 'c1', name: 'Fast' } }), '', 'cid'))).not.toHaveProperty('courierPartnerId');
  });
  test('refused before sending', () => {
    expect(manualProblem(d(), 'idle', NOW)).toBe('');
    expect(manualProblem(d({ reference: '' }), 'idle', NOW)).toMatch(/UTR/);
    expect(manualProblem(d({ reference: '', method: 'cash' }), 'idle', NOW)).toBe('');
    expect(manualProblem(d({ note: '' }), 'idle', NOW)).toMatch(/No screenshot/);
    expect(manualProblem(d({ files: [{ uri: 'x' }] as never, note: '' }), 'reading', NOW)).toMatch(/still being read/);
    expect(manualProblem(d({ payeeName: '' }), 'idle', NOW)).toMatch(/who was paid/);
    expect(manualProblem(d({ toCourier: true }), 'idle', NOW)).toMatch(/courier partner/);
    expect(manualProblem(d({ transactionAt: '2026-12-30T09:00:00Z' }), 'idle', NOW)).toMatch(/future/);
  });
});

describe('edit a bank transfer', () => {
  const t = { reference: 'U1', paidOn: '2026-12-20T00:00:00Z', note: '', payments: [] };
  test('one payment: UTR, date, note and why', () => {
    expect(transferBody({ ...transferDraft(t), reference: ' U2 ', reason: ' typo ' })).toEqual({ reference: 'U2', paidOn: '2026-12-20', note: '', reason: 'typo' });
  });
  test('several payments must add up to the same amount, to the paisa', () => {
    const rows = [{ reference: 'A', amount: '600.10', paidOn: '2026-12-20' }, { reference: 'B', amount: '399.90', paidOn: '2026-12-21' }];
    expect(transferBody({ ...transferDraft(t), rows, reason: 'split' })).toEqual({ payments: [{ reference: 'A', amount: 600.1, paidOn: '2026-12-20' }, { reference: 'B', amount: 399.9, paidOn: '2026-12-21' }], note: '', reason: 'split' });
    expect(rowsProblem(rows, 1000)).toBe('');
    expect(rowsProblem([{ amount: '600' }, { amount: '300' }], 1000)).toBe('The payments add up to ₹900, ₹100 short of ₹1,000.');
    expect(transferProblem({ ...transferDraft(t), rows, reason: '' }, 1000)).toMatch(/why/);
    expect(transferProblem({ ...transferDraft(t), rows: [{ ...rows[0], reference: '' }], reason: 'x' }, 600.1)).toMatch(/UTR and the date/);
  });
});

test('the endpoints', async () => {
  const calls: string[] = [];
  const http = {
    get: async (p: string) => { calls.push(`GET ${p}`); return {}; },
    put: async (p: string) => { calls.push(`PUT ${p}`); return {}; },
    post: async (p: string) => { calls.push(`POST ${p}`); return {}; },
    upload: async (p: string, f: FormData) => { calls.push(`UPLOAD ${p} ${f.get('clientId')}`); return {}; },
  } as never;
  const b = createBankTransfersApi(http);
  await b.details('t1');
  await b.edit('t1', { note: '', reason: 'x' });
  await b.withdraw('t1');
  await createPayDeskApi({ http, isWeb: false }).addManual([['clientId', 'c']], []);
  expect(calls).toEqual(['GET /staff/bank-transfers/t1/details', 'PUT /staff/bank-transfers/t1', 'POST /staff/bank-transfers/t1/withdraw', 'UPLOAD /payment-requests/manual c']);
});
