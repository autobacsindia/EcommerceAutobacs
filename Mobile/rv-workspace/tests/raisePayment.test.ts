import { supplierPaymentFields, type SupplierPaymentInput } from '../src/api/money';
import { createTeamsApi, expenseFields } from '../src/api/teams';
import { payeeDraft } from '../src/lib/payee';

const obj = (f: [string, string][]) => Object.fromEntries(f);
const bank = { ...payeeDraft(null, 'bank'), name: ' New Co ', accountName: 'New Co', accountNumber: '1234 5678', ifsc: 'hdfc0001234' };

describe('raise an expense: everything RV web sends', () => {
  const base = { category: 'rent', description: 'x', clientId: 'c', payee: { ...payeeDraft(null), name: 'Om' } };
  test('a foreign bill sends foreignAmount, never rupees; the order, task, project and other number go along', () => {
    expect(obj(expenseFields({ ...base, amount: '22950', currency: 'THB', orderId: 'o1', taskId: 't1', project: ' PRJ-0007 ', reference: ' INV-1 ' }))).toEqual({
      currency: 'THB', foreignAmount: '22950', description: 'x', project: 'PRJ-0007', task: 't1', reference: 'INV-1', clientId: 'c', payee: '{"name":"Om","method":""}', category: 'rent', orderId: 'o1',
    });
  });
  test('a saved supplier goes by id, with no payee; bank details go as typed', () => {
    const f = obj(expenseFields({ ...base, amount: '10', supplierId: 's1' }));
    expect(f.supplierId).toBe('s1');
    expect(f).not.toHaveProperty('payee');
    expect(JSON.parse(obj(expenseFields({ ...base, amount: '10', payee: bank })).payee)).toMatchObject({ method: 'bank', accountNumber: '12345678', ifsc: 'HDFC0001234', swift: '' });
  });
  test('the QR goes in its own field', async () => {
    let sent: FormData | undefined;
    const http = { upload: async (_p: string, f: FormData) => { sent = f; return { request: { id: '1', number: 'PR-1' } }; } } as never;
    await createTeamsApi({ http, isWeb: false }).raiseExpense({ ...base, amount: '10', bills: [], qr: [{ uri: 'file:///q.jpg', name: 'q.jpg', type: 'image/jpeg' } as never] });
    expect(sent!.has('qr')).toBe(true);
    expect(sent!.has('bill')).toBe(false);
  });
});

describe('pay a supplier not saved yet, or in another currency', () => {
  const base: Omit<SupplierPaymentInput, 'bills'> = { amount: '500', description: 'mats', reference: '', useCredit: false, clientId: 'c', marginReason: '' };
  test('new supplier: its details, and the save tick', () => {
    const f = obj(supplierPaymentFields({ ...base, payee: bank, saveSupplier: true }));
    expect(f).toMatchObject({ currency: 'INR', amount: '500', saveSupplier: 'true', clientId: 'c' });
    expect(JSON.parse(f.payee)).toMatchObject({ name: 'New Co', method: 'bank' });
  });
  test('a picked supplier never sends typed details or the save tick', () => {
    const f = obj(supplierPaymentFields({ ...base, supplierId: 's1', payee: bank, saveSupplier: true, currency: 'USD', useCredit: true }));
    expect(f).toEqual({ currency: 'USD', foreignAmount: '500', description: 'mats', clientId: 'c', supplierId: 's1', useCredit: 'true' });
  });
});
