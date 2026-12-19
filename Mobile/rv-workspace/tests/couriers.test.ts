/**
 * Courier partners (lib/couriers.ts + api/ops.ts paths): the same checks and
 * bodies as RV web's CourierPartners / SupplierForm / RecordCourierPayment.
 */
import { opsPaths } from '../src/api/ops';
import {
  courierBankEdited, courierBody, courierPayLine, courierPaymentFields, courierPaymentProblem, courierProblem, courierToInput,
  EMPTY_COURIER, hiddenAccount, type CourierInput, type CourierPartner,
} from '../src/lib/couriers';

const partner = (over: Partial<CourierPartner['payment']> = {}, rest: Partial<CourierPartner> = {}): CourierPartner => ({
  id: 'c1', name: 'Delhivery', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: 'Delhivery Ltd', accountNumber: '50200012345678', accountMasked: 'XXXX5678', ifsc: 'HDFC0001234', swift: '', bankName: 'HDFC', hasQr: false, qrUpdatedAt: null, ...over },
  active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '2026-12-01T00:00:00Z', can: { edit: true, recordPayment: true },
  ...rest,
});
const input = (over: Partial<CourierInput> = {}, pay: Partial<CourierInput['payment']> = {}): CourierInput => ({
  ...EMPTY_COURIER, name: 'Delhivery', ...over,
  payment: { ...EMPTY_COURIER.payment, accountName: 'Delhivery Ltd', accountNumber: '50200012345678', ifsc: 'HDFC0001234', ...pay },
});

describe('record a courier payment', () => {
  test.each([
    ['', 'pickups week 1', 'Enter the amount owed, in rupees.'],
    ['0', 'pickups week 1', 'Enter the amount owed, in rupees.'],
    ['-5', 'pickups week 1', 'Enter the amount owed, in rupees.'],
    ['abc', 'pickups week 1', 'Enter the amount owed, in rupees.'],
    ['10.555', 'pickups week 1', 'Rupees with at most two decimals (paise).'],
    ['850', 'ab', 'Say what it is for (e.g. pickups 1–7 December).'],
    ['850.50', 'pickups week 1', ''],
  ])('amount %p details %p → %p', (amount, details, want) => {
    expect(courierPaymentProblem(amount, details)).toBe(want);
  });

  test('sends the amount as typed (rupees), the details trimmed and one client id', () => {
    expect(courierPaymentFields(' 850.5 ', '  pickups  ', 'k1')).toEqual([['amount', '850.5'], ['description', 'pickups'], ['clientId', 'k1']]);
  });
});

describe('pay line', () => {
  test('bank, UPI, QR and none read like RV web', () => {
    expect(courierPayLine(partner())).toBe('HDFC · Delhivery Ltd · A/c 50200012345678 · HDFC0001234');
    expect(courierPayLine(partner({ accountNumber: '' }))).toBe('HDFC · Delhivery Ltd · A/c XXXX5678 · HDFC0001234');
    expect(courierPayLine(partner({ method: 'upi', upiId: 'del@hdfc' }))).toBe('UPI · del@hdfc');
    expect(courierPayLine(partner({ method: 'qr', hasQr: true }))).toBe('QR code (scan to pay)');
    expect(courierPayLine(partner({ method: 'qr', hasQr: false }))).toBe('QR code — picture not uploaded yet');
    expect(courierPayLine(partner({ method: 'none' }))).toBe('');
  });
});

describe('add / edit form', () => {
  test('a new partner needs a name and full bank details; no reason', () => {
    expect(courierProblem(input({ name: 'D' }), 'ifsc', { editing: null, hasNewQr: false })).toMatch(/name/);
    expect(courierProblem(input({}, { accountNumber: '' }), 'ifsc', { editing: null, hasNewQr: false })).toBe('Enter the account number.');
    expect(courierProblem(input({}, { ifsc: 'HDFC123' }), 'ifsc', { editing: null, hasNewQr: false })).toMatch(/IFSC is 11/);
    expect(courierProblem(input(), 'ifsc', { editing: null, hasNewQr: false })).toBe('');
  });

  test('QR needs a picture unless one is saved', () => {
    const qr = input({}, { method: 'qr' });
    expect(courierProblem(qr, 'ifsc', { editing: null, hasNewQr: false })).toBe('Choose the picture of their QR code.');
    expect(courierProblem(qr, 'ifsc', { editing: null, hasNewQr: true })).toBe('');
    const saved = partner({ method: 'qr', hasQr: true });
    expect(courierProblem({ ...qr, reason: 'checked' }, 'ifsc', { editing: saved, hasNewQr: false })).toBe('');
  });

  test('an edit needs a reason; accounts may leave the hidden account number empty', () => {
    const forAccounts = partner({ accountNumber: '' });
    expect(hiddenAccount(forAccounts)).toBe(true);
    expect(hiddenAccount(partner())).toBe(false);
    const v = { ...courierToInput(forAccounts), reason: '' };
    expect(courierProblem(v, 'ifsc', { editing: forAccounts, hasNewQr: false })).toMatch(/why you are changing/);
    expect(courierProblem({ ...v, reason: 'phone changed' }, 'ifsc', { editing: forAccounts, hasNewQr: false })).toBe('');
  });

  test('the body: GSTIN upper-cased, spaces out of the number, the other bank code cleared, reason only on an edit', () => {
    const v = input({ gstin: ' 32abcde1234f1z5 ', reason: ' moved bank ' }, { accountNumber: '5020 0012 345678', ifsc: 'hdfc0001234', swift: 'XX' });
    const created = courierBody(v, 'ifsc', false);
    expect(created).not.toHaveProperty('reason');
    expect(created.gstin).toBe('32ABCDE1234F1Z5');
    expect(created.payment).toMatchObject({ accountNumber: '50200012345678', ifsc: 'HDFC0001234', swift: '' });
    expect(courierBody(v, 'ifsc', true).reason).toBe('moved bank');
    expect(courierBody(input({}, { method: 'qr', ifsc: 'X' }), 'ifsc', false).payment).toMatchObject({ method: 'qr', ifsc: '', swift: '' });
  });

  test('a change of where they are paid is noticed (and a new QR counts); first details are not a change', () => {
    const before = partner();
    expect(courierBankEdited(before, courierToInput(before), 'ifsc', false)).toBe(false);
    expect(courierBankEdited(before, { ...courierToInput(before), payment: { ...courierToInput(before).payment, accountNumber: '1111' } }, 'ifsc', false)).toBe(true);
    const qr = partner({ method: 'qr', hasQr: true });
    expect(courierBankEdited(qr, courierToInput(qr), 'ifsc', false)).toBe(false);
    expect(courierBankEdited(qr, courierToInput(qr), 'ifsc', true)).toBe(true);
    expect(courierBankEdited(partner({ method: 'none' }), input(), 'ifsc', false)).toBe(false);
    expect(courierBankEdited(null, input(), 'ifsc', false)).toBe(false);
  });
});

test('paths are RV web’s own endpoints', () => {
  expect(opsPaths.couriers('active')).toBe('/courier-partners?status=active');
  expect(opsPaths.couriers('all', 'abc')).toBe('/courier-partners?status=all&after=abc');
  expect(opsPaths.courierPayments('pending', null, null)).toBe('/courier-partners/payments?tab=pending');
  expect(opsPaths.courierPayments('paid', 'c1', 'cur')).toBe('/courier-partners/payments?tab=paid&partner=c1&cursor=cur');
  expect(opsPaths.recordCourierPayment('c 1')).toBe('/courier-partners/c%201/payments');
  expect(opsPaths.courierActive('c1')).toBe('/courier-partners/c1/active');
  expect(opsPaths.courierQrFile('c1', '2026-12-01')).toBe('/api/v1/courier-partners/c1/qr?v=2026-12-01');
  expect(opsPaths.approvals).toBe('/approvals/summary');
});
