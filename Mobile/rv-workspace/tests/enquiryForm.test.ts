import { clientId } from '../src/api/work';
import { createSupplyApi, type EnquiryFull } from '../src/api/supply';
import type { Http } from '../src/api/http';
import { blankItem, draftFrom, EMPTY_ENQUIRY, enquiryBody, enquiryProblem, rupeesText, validFormKey, type EnquiryDraft } from '../src/lib/enquiryForm';

const saved: EnquiryFull = {
  id: 'e1', ref: 'EQ-1', status: 'replied', neededBy: '2026-12-19T18:30:00.000Z', deliverTo: 'Kochi', notes: 'Black only', showTargetPrice: true,
  contactName: 'A', createdByName: 'A', createdAt: '2026-12-01T05:00:00.000Z', updatedAt: '2026-12-02T05:00:00.000Z',
  closedAt: null, closedByName: '', closeNote: '', chosenSupplierRow: null,
  items: [
    { id: 'i1', productId: 'p1', name: 'Roof rack', brand: 'X', partNo: 'RR-1', fitment: 'Thar', qty: 2, unit: 'sets', targetPaise: 45050, note: 'black' },
    { id: 'i2', name: 'Horn', brand: '', partNo: '', fitment: '', qty: 1, unit: 'weird', targetPaise: null, note: '' },
  ],
  suppliers: [{ id: 'row1', supplierId: 's1', name: 'Om Auto', phone: '9820000000', sentAt: null, repliedAt: null, note: '', quotes: [] }],
  best: {},
};
const ok = (over: Partial<EnquiryDraft> = {}): EnquiryDraft => ({
  ...EMPTY_ENQUIRY(), items: [blankItem({ name: 'Roof rack', qty: '2', target: '450.50' })], suppliers: [{ id: 's1', name: 'Om', phone: '' }], ...over,
});

describe('enquiry form', () => {
  test('a saved enquiry fills the form: ids kept, paise as rupees text, India date, an unknown unit falls back to pcs', () => {
    const d = draftFrom(saved);
    expect(d.items[0]).toMatchObject({ key: 'i1', id: 'i1', productId: 'p1', qty: '2', unit: 'sets', target: '450.50' });
    expect(d.items[1]).toMatchObject({ id: 'i2', productId: null, unit: 'pcs', target: '' });
    expect(d.suppliers).toEqual([{ id: 's1', name: 'Om Auto', phone: '9820000000' }]);
    // 18:30 UTC on the 19th is the start of the 20th in India.
    expect(d.neededBy).toBe('2026-12-20');
    expect(rupeesText(45000)).toBe('450');
  });

  test('what stops a save, in order', () => {
    expect(enquiryProblem(ok({ items: [blankItem()] }))).toBe('Add at least one item.');
    expect(enquiryProblem(ok({ items: [blankItem({ name: 'A' })] }))).toMatch(/2 letters/);
    expect(enquiryProblem(ok({ items: [blankItem({ name: 'Horn', target: '12.345' })] }))).toMatch(/Horn: the target price/);
    expect(enquiryProblem(ok({ items: [blankItem({ name: 'Horn', target: '0' })] }))).toMatch(/target price/);
    for (const qty of ['', '0', '1.5', '100001']) expect(enquiryProblem(ok({ items: [blankItem({ name: 'Horn', qty })] }))).toBe('Horn: enter the quantity (1 or more).');
    expect(enquiryProblem(ok({ suppliers: [] }))).toBe('Pick at least one supplier.');
    expect(enquiryProblem(ok())).toBe('');
  });

  test('a new enquiry sends formKey, never updatedAt; blank rows are left out; rupees go as typed', () => {
    const d = ok({ items: [blankItem({ name: 'Roof rack', qty: '2', target: '450.50', productId: 'p1' }), blankItem()], neededBy: '2026-12-20', showTargetPrice: true });
    const body = enquiryBody(d, { formKey: 'ws-abc12345' });
    expect(body).toEqual({
      items: [{ productId: 'p1', name: 'Roof rack', brand: '', partNo: '', fitment: '', qty: 2, unit: 'pcs', target: '450.50', note: '' }],
      supplierIds: ['s1'], neededBy: '2026-12-20', deliverTo: '', notes: '', showTargetPrice: true, formKey: 'ws-abc12345',
    });
    expect('updatedAt' in body).toBe(false);
  });

  test('an edit sends the updatedAt it was read with and each kept item id; no price is worked out here', () => {
    const body = enquiryBody(draftFrom(saved), { updatedAt: saved.updatedAt });
    expect(body.updatedAt).toBe('2026-12-02T05:00:00.000Z');
    expect('formKey' in body).toBe(false);
    expect(body.items.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect(body.items[0]).toMatchObject({ target: '450.50', qty: 2 });
    expect(JSON.stringify(body)).not.toMatch(/paise|total/i);
  });

  test('the app’s save key is one the server accepts (it silently ignores any other shape)', () => {
    for (let i = 0; i < 20; i++) expect(validFormKey(clientId())).toBe(true);
    expect(validFormKey('short')).toBe(false);
    expect(validFormKey('has space 123')).toBe(false);
  });
});

describe('enquiry API paths', () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const answer = { enquiry: saved, products: [{ id: 'p1', name: 'Roof rack', sku: 'RR', image: '', price: 100 }], suppliers: [{ id: 's1', name: 'Om', phone: '98', contactPerson: 'R', payment: { accountNumber: '123456789' } }] };
  const http = {
    get: async (path: string) => { calls.push({ method: 'GET', path }); return answer; },
    post: async (path: string, body: unknown) => { calls.push({ method: 'POST', path, body }); return answer; },
    put: async (path: string, body: unknown) => { calls.push({ method: 'PUT', path, body }); return answer; },
  } as unknown as Http;
  const api = createSupplyApi({ http });

  test('create, update, catalogue and supplier search hit the panel endpoints', async () => {
    const body = enquiryBody(ok(), { formKey: 'ws-abc12345' });
    await api.createEnquiry(body);
    await api.updateEnquiry('e 1', enquiryBody(ok(), { updatedAt: 'u1' }));
    const products = await api.enquiryProducts(' roof rack ');
    const named = await api.enquirySuppliers('om');
    const all = await api.enquirySuppliers('  ');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /supplier-enquiries', 'PUT /supplier-enquiries/e%201', 'GET /supplier-enquiries/products?q=roof%20rack',
      'GET /suppliers?q=om&status=active', 'GET /suppliers?status=active&sort=name',
    ]);
    expect(calls[0].body).toEqual(body);
    // The catalogue price is not carried into the form; a supplier option carries no bank details.
    expect(products).toEqual([{ id: 'p1', name: 'Roof rack', sku: 'RR', image: '' }]);
    expect(named).toEqual([{ id: 's1', name: 'Om', phone: '98', contactPerson: 'R' }]);
    expect(all).toEqual(named);
  });
});
