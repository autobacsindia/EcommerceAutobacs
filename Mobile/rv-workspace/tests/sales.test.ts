import { createSalesApi, salesPaths, type SalesProduct, type SalesQuotation } from '../src/api/sales';
import { createMockSalesApi } from '../src/api/salesMock';
import {
  MAX_QTY, maxQuantity, lineProblem as quantityProblem, accountChangeProblems, accountTypeBody, addProduct, altMobileProblem, approvalBlocks, customLine, discountRuleProblem, editState, emptyForm,
  formFromQuotation, formProblem, isDeepDiscount, lineProblem, mobileProblem, moveLine, normalizeMobile, quotationBody, quotationMessage, revisionLine,
  type FormLine, type QuotationForm,
} from '../src/lib/sales';
import { accessFor } from '../src/lib/roles';
import type { Http } from '../src/api/http';
import type { Me } from '../src/api/types';

const product: SalesProduct = { id: 'p1', name: 'Flares', sku: 'F', image: '', price: 1000, available: true, variants: [{ id: 'v1', label: 'Thar', price: 900, available: true }] };
const line = (p: Partial<FormLine> = {}): FormLine => ({ key: 'p1:', custom: false, productId: 'p1', variantId: null, name: 'Flares', listPrice: 1000, quantity: 1, offer: '', ...p });
const good = (p: Partial<QuotationForm> = {}): QuotationForm => ({
  ...emptyForm(), saleType: 'b2c',
  customer: { name: 'Arjun Menon', email: '', phone: '+91 98765 43210', alternatePhone: '' },
  address: { houseNumber: 'Rose Villa', addressLine1: 'MG Road, Edappally', landmark: 'Opp. Lulu Mall', addressLine2: '', city: 'Kochi', state: 'Kerala', postalCode: '682024' },
  lines: [line()], ...p,
});

function fakeHttp() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const answer = (path: string) => (path.includes('/products') ? { products: [product] } : { quotation: { id: 'q1' }, customer: { id: 'c1' }, sale: { id: 's1' } });
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer(path); };
  const http = { get: on('GET'), post: on('POST'), put: on('PUT'), del: on('DELETE') } as unknown as Http;
  return { http, calls };
}

describe('paths are the panel’s own', () => {
  test('quotation, customer, past-sale and rating paths', () => {
    expect(salesPaths.products('  bull bar ')).toBe('/staff/sales/products?q=bull%20bar');
    expect(salesPaths.quotation('q/1')).toBe('/staff/sales/quotations/q%2F1');
    expect(salesPaths.requestApproval('q1')).toBe('/staff/sales/quotations/q1/approval/request');
    expect(salesPaths.customers({ filter: 'all' })).toBe('/staff/customers?filter=all');
    expect(salesPaths.customers({ filter: 'likely_business', q: ' a&b ', cursor: 'c1' })).toBe('/staff/customers?filter=likely_business&q=a%26b&cursor=c1');
    expect(salesPaths.accountType('c1')).toBe('/staff/customers/c1/account-type');
    expect(salesPaths.pastSales({})).toBe('/staff/past-sales');
    expect(salesPaths.pastSales({ q: 'nair', from: '2026-11-01', to: '2026-11-30', deleted: true, cursor: 'x' }))
      .toBe('/staff/past-sales?q=nair&from=2026-11-01&to=2026-11-30&deleted=1&cursor=x');
    expect(salesPaths.restorePastSale('s1')).toBe('/staff/past-sales/s1/restore');
    expect(salesPaths.pastSales({ filters: { seller: 'none', min: '500' } })).toBe('/staff/past-sales?seller=none&min=500');
    expect(salesPaths.pastSaleTotals({ from: '', to: '2026-11-30', seller: 'u9' })).toBe('/staff/past-sales/totals?to=2026-11-30&seller=u9');
    expect(salesPaths.ratings('2026-12')).toBe('/order-ratings/panel/monthly?month=2026-12');
  });

  test('create posts, edit puts, delete deletes; a short search never reaches the server', async () => {
    const { http, calls } = fakeHttp();
    const api = createSalesApi(http);
    const body = quotationBody(good());
    await api.createQuotation(body);
    await api.updateQuotation('q1', body);
    await api.requestApproval('q1', '  repeat customer ');
    await api.deletePastSale('s1');
    await api.restorePastSale('s1');
    await expect(api.products('a')).resolves.toEqual([]);
    await expect(api.products('fl')).resolves.toEqual([product]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /staff/sales/quotations', 'PUT /staff/sales/quotations/q1', 'POST /staff/sales/quotations/q1/approval/request',
      'DELETE /staff/past-sales/s1', 'POST /staff/past-sales/s1/restore', 'GET /staff/sales/products?q=fl',
    ]);
    expect(calls[2].body).toEqual({ reason: 'repeat customer' });
  });
});

describe('phone numbers', () => {
  test('as people type them', () => {
    expect(normalizeMobile('+91 98765-43210')).toBe('9876543210');
    expect(normalizeMobile('098765 43210')).toBe('9876543210');
    expect(mobileProblem('')).toMatch(/Enter/);
    expect(mobileProblem('98765')).toMatch(/Too short/);
    expect(mobileProblem('1234567890')).toMatch(/starts with/);
    expect(mobileProblem('98765 43210')).toBe('');
    expect(altMobileProblem('', '9876543210')).toBe('');
    expect(altMobileProblem('+919876543210', '98765 43210')).toMatch(/Same as/);
  });
});

describe('quotation lines', () => {
  test('picking the same product again adds one, capped at 100; a variant is its own line', () => {
    let lines = addProduct([], product);
    lines = addProduct(lines, product);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: 2, listPrice: 1000, offer: '' });
    lines = addProduct(lines, product, product.variants[0]);
    expect(lines[1]).toMatchObject({ key: 'p1:v1', variantId: 'v1', name: 'Flares — Thar', listPrice: 900 });
    expect(addProduct([line({ quantity: 100 })], product)[0].quantity).toBe(100);
  });

  test('offer rules: ₹1 … website price; a custom item needs a name and a price', () => {
    expect(lineProblem(line())).toBe('');
    expect(lineProblem(line({ offer: '0' }))).toMatch(/at least ₹1/);
    expect(lineProblem(line({ offer: '1001' }))).toMatch(/more than/);
    expect(lineProblem(line({ offer: 'abc' }))).toMatch(/at least ₹1/);
    expect(lineProblem(customLine('', 1))).toMatch(/Name/);
    expect(lineProblem({ ...customLine('Fitting', 1) })).toMatch(/price/);
    expect(lineProblem({ ...customLine('Fitting', 1), offer: '2500' })).toBe('');
  });

  test('under half the website price is flagged; custom items never', () => {
    expect(isDeepDiscount(line({ offer: '499' }))).toBe(true);
    expect(isDeepDiscount(line({ offer: '500' }))).toBe(false);
    expect(isDeepDiscount(line())).toBe(false);
    expect(isDeepDiscount({ ...customLine('x', 1), offer: '1' })).toBe(false);
  });

  test('moving a line never wraps', () => {
    const a = line({ key: 'a' }); const b = line({ key: 'b' });
    expect(moveLine([a, b], 0, 1).map((l) => l.key)).toEqual(['b', 'a']);
    expect(moveLine([a, b], 0, -1)).toEqual([a, b]);
    expect(moveLine([a, b], 1, 1)).toEqual([a, b]);
  });
});

describe('quantity limits are the server’s', () => {
  test('100 a line; a Carkart quotation takes 10,000', () => {
    expect(maxQuantity()).toBe(MAX_QTY);
    expect(maxQuantity({ partner: null })).toBe(100);
    expect(maxQuantity({ partner: { companyName: 'Carkart buyer' } })).toBe(10_000);
    expect(addProduct([line({ quantity: 100 })], product, undefined, 10_000)[0].quantity).toBe(101);
    expect(addProduct([line({ quantity: 10_000 })], product, undefined, 10_000)[0].quantity).toBe(10_000);
  });
  test('an emptied quantity box must be filled before saving', () => {
    expect(quantityProblem(line({ quantity: 0 }))).toBe('Enter the quantity');
    expect(quantityProblem(line({ quantity: 1 }))).toBe('');
  });
});

describe('the form is checked before it is sent', () => {
  test('first problem, in order', () => {
    expect(formProblem(emptyForm())).toMatch(/B2B .* or B2C/);
    expect(formProblem(good({ saleType: 'b2b' }))).toMatch(/company name/);
    expect(formProblem(good({ saleType: 'b2b', company: { legalName: 'Shree', gstin: 'short' } }))).toMatch(/GSTIN/);
    expect(formProblem(good({ customer: { name: 'A M', email: '', phone: '123', alternatePhone: '' } }))).toMatch(/Mobile number/);
    expect(formProblem(good({ address: { ...good().address, landmark: ' ' } }))).toMatch(/landmark/);
    expect(formProblem(good({ address: { ...good().address, postalCode: '6820' } }))).toMatch(/PIN/);
    expect(formProblem(good({ lines: [] }))).toMatch(/at least one product/);
    expect(formProblem(good({ lines: [line({ offer: '5000' })] }))).toMatch(/marked in red/);
    expect(formProblem(good({ discountPercent: '5' }))).toMatch(/reason/);
    expect(formProblem(good(), { needsNotPaidCheck: true })).toMatch(/not paid/);
    expect(formProblem(good({ confirmNotPaid: true }), { needsNotPaidCheck: true })).toBe('');
    expect(formProblem(good())).toBe('');
  });

  test('discount rules', () => {
    expect(discountRuleProblem('', '')).toBe('');
    expect(discountRuleProblem('0', '')).toBe('');
    expect(discountRuleProblem('x', '')).toMatch(/percentage/);
    expect(discountRuleProblem('7.255', 'ok reason')).toMatch(/2 decimals/);
    expect(discountRuleProblem('100', 'ok reason')).toMatch(/less than 100/);
    expect(discountRuleProblem('7.25', 'ok reason')).toBe('');
  });
});

describe('the body carries ids, quantities, offers and a percent — never a total', () => {
  test('B2C with a discount and a custom item', () => {
    const body = quotationBody(good({
      lines: [line({ quantity: 2, offer: '950' }), line({ key: 'p1:v1', variantId: 'v1' }), { ...customLine(' Fitting ', 1), offer: '2500' }],
      discountPercent: '5', discountReason: ' repeat ', notes: ' call first ',
    }));
    expect(body.items).toEqual([
      { product: 'p1', variantId: null, quantity: 2, offerPrice: 950 },
      { product: 'p1', variantId: 'v1', quantity: 1, offerPrice: null },
      { custom: true, name: 'Fitting', quantity: 1, price: 2500 },
    ]);
    expect(body.discount).toEqual({ percent: 5, reason: 'repeat' });
    expect(body.customer).toEqual({ name: 'Arjun Menon', email: '', phone: '9876543210', alternatePhone: '', whatsappOptIn: true });
    expect(body.shippingAddress).toMatchObject({ fullName: 'Arjun Menon', phone: '9876543210', postalCode: '682024' });
    expect(body.buyer).toEqual({ type: 'individual' });
    expect(body.notes).toBe('call first');
    expect(body).not.toHaveProperty('confirmNotPaid');
    const flat = JSON.stringify(body);
    for (const key of ['total', 'subtotal', 'amount', 'listPrice']) expect(flat).not.toContain(`"${key}`);
  });

  test('B2B: no % discount; bill-to folds the house number into line 1; confirmNotPaid only when asked', () => {
    const body = quotationBody(good({ saleType: 'b2b', company: { legalName: ' Shree Motors ', gstin: '32abcde1234f1z5' }, discountPercent: '5', discountReason: 'x', confirmNotPaid: true }), { needsNotPaidCheck: true });
    expect(body.discount).toBeNull();
    expect(body.buyer).toEqual({
      type: 'enterprise', legalName: 'Shree Motors', gstin: '32ABCDE1234F1Z5',
      billingAddress: { addressLine1: 'Rose Villa, MG Road, Edappally', addressLine2: '', city: 'Kochi', postalCode: '682024' },
    });
    expect(body.confirmNotPaid).toBe(true);
    expect(body).not.toHaveProperty('notes');
  });
});

describe('editing', () => {
  const saved = (p: Partial<SalesQuotation> = {}): SalesQuotation => ({
    id: 'q1', number: 'QT-1', version: 1, status: 'open', hold: null,
    customer: { name: 'Arjun', phone: '9876543210', email: 'a@example.test' },
    shippingAddress: { houseNumber: 'Rose Villa', addressLine1: 'MG Road', landmark: 'Lulu', city: 'Kochi', state: 'Kerala', postalCode: '682024' },
    items: [
      { product: 'p1', variantId: 'v1', name: 'Flares', variantLabel: 'Thar', quantity: 2, price: 800, listPrice: 900, custom: false },
      { product: 'p2', variantId: null, name: 'Lamp', variantLabel: null, quantity: 1, price: 500, listPrice: null, custom: false },
      { product: null, variantId: null, name: 'Fitting', variantLabel: null, quantity: 1, price: 2500, listPrice: null, custom: true },
    ],
    subtotal: 4600, discount: { percent: 5, amount: 230, reason: 'repeat' }, totalAmount: 4370,
    approval: { state: 'not_needed', percent: null, threshold: 10, priceKey: null, reason: null, requestedByName: null, requestedAt: null, decidedByName: null, decidedAt: null },
    notes: 'n', validUntil: '2026-12-20T00:00:00Z', salesPerson: 'R', orderId: null, createdAt: '2026-12-01T00:00:00Z',
    buyer: { type: 'individual', legalName: '', gstin: '', billingAddress: null },
    ...p,
  });

  test('the form opens with what the server saved, and sends the same lines back', () => {
    const f = formFromQuotation(saved());
    expect(f.saleType).toBe('b2c');
    expect(f.lines.map((l) => [l.name, l.listPrice, l.offer, l.custom])).toEqual([
      ['Flares — Thar', 900, '800', false], ['Lamp', 500, '', false], ['Fitting', 0, '2500', true],
    ]);
    expect(f.discountPercent).toBe('5');
    expect(quotationBody(f).items).toEqual([
      { product: 'p1', variantId: 'v1', quantity: 2, offerPrice: 800 },
      { product: 'p2', variantId: null, quantity: 1, offerPrice: null },
      { custom: true, name: 'Fitting', quantity: 1, price: 2500 },
    ]);
  });

  test('who may edit: open / expired; accepted only while the server allows', () => {
    expect(editState(saved())).toMatchObject({ allowed: true, reopening: false, needsNotPaidCheck: false });
    expect(editState(saved({ status: 'expired' })).allowed).toBe(true);
    expect(editState(saved({ status: 'cancelled' }))).toMatchObject({ allowed: false, reason: expect.stringMatching(/cancelled/) });
    expect(editState(saved({ status: 'accepted' })).allowed).toBe(false);
    expect(editState(saved({ status: 'accepted', editAfterAccept: { allowed: false, reason: 'Already paid.', payDetailsShared: false } })))
      .toMatchObject({ allowed: false, reason: 'Already paid.' });
    expect(editState(saved({ status: 'accepted', editAfterAccept: { allowed: true, reason: null, payDetailsShared: true } })))
      .toMatchObject({ allowed: true, reopening: true, needsNotPaidCheck: true });
  });

  test('sharing waits for approval; the WhatsApp words are RV web’s', () => {
    expect(approvalBlocks({ state: 'not_needed' })).toBe(false);
    expect(approvalBlocks({ state: 'approved' })).toBe(false);
    expect(approvalBlocks({ state: 'pending' })).toBe(true);
    expect(approvalBlocks({ state: 'needed' })).toBe(true);
    expect(quotationMessage({ number: 'QT-1', customer: { name: ' Arjun Menon ' } }, '₹4,370', '20 Dec')).toBe(
      'Hi Arjun, thank you for your interest in Autobacs India.\nPlease find our quotation QT-1 for ₹4,370.\nPrices are held until 20 Dec.\nOnce you confirm, we will share the payment details.',
    );
  });
});

describe('customers: B2B / B2C', () => {
  const biz = { legalName: ' Shree Motors ', tradeName: '', gstin: '32abcde1234f1z5' };
  test('a change needs a choice, GST details for a business, and a reason', () => {
    expect(accountChangeProblems(null, biz, '')).toMatchObject({ choice: expect.any(String), reason: expect.any(String) });
    expect(accountChangeProblems('business', { legalName: '', tradeName: '', gstin: '123' }, 'ok reason')).toMatchObject({ legalName: expect.any(String), gstin: expect.any(String) });
    expect(accountChangeProblems('business', biz, 'sent GST certificate')).toEqual({});
    expect(accountChangeProblems('personal', { legalName: '', tradeName: '', gstin: '' }, 'asked')).toEqual({});
  });
  test('the body carries the type the screen showed', () => {
    expect(accountTypeBody('business', biz, ' cert ', 'individual')).toEqual({
      accountType: 'business', business: { legalName: 'Shree Motors', gstin: '32ABCDE1234F1Z5' }, reason: 'cert', expectedType: 'individual',
    });
    expect(accountTypeBody('personal', biz, 'asked', 'enterprise')).toEqual({ accountType: 'personal', reason: 'asked', expectedType: 'enterprise' });
  });
});

describe('who sees the sales pages (RV web navFor)', () => {
  const staff = (s: Partial<NonNullable<Me['staff']>>): Pick<Me, 'role' | 'staff'> => ({
    role: 'staff', staff: { team: 'sales', teamLabel: 'GTM', isHead: false, roleLabel: null, canSell: false, ...s } as NonNullable<Me['staff']>,
  });
  const flags = (me: Pick<Me, 'role' | 'staff'>) => {
    const a = accessFor(me);
    return [a.newQuotation, a.customers, a.pastSales, a.salesRatings];
  };
  test('sellers make quotations and see past sales; only the GTM head sees ratings', () => {
    expect(flags(staff({ canSell: true, isHead: true }))).toEqual([true, false, true, true]);
    expect(flags(staff({ canSell: true }))).toEqual([true, false, true, false]);
    expect(flags(staff({ canSell: false }))).toEqual([false, false, false, false]);
  });
  test('accounts: customers and past sales; other teams and heads: none', () => {
    expect(flags(staff({ team: 'accounts' }))).toEqual([false, true, true, false]);
    expect(flags(staff({ team: 'operations', isHead: true }))).toEqual([false, false, false, false]);
    expect(flags(staff({ team: 'marketing', isHead: true }))).toEqual([false, false, false, false]);
  });
  test('admin oversees: everything but making quotations', () => {
    expect(flags({ role: 'admin', staff: null })).toEqual([false, true, true, true]);
  });
  test('signed out: nothing', () => {
    expect(accessFor(null)).toMatchObject({ newQuotation: false, customers: false, pastSales: false, salesRatings: false });
  });
});

describe('the demo server', () => {
  const work = { quotation: async () => { throw new Error('none'); } };
  test('prices the quotation itself, refuses an offer above the website price, and a stale account type', async () => {
    const api = createMockSalesApi(work);
    const [p] = await api.products('hella');
    const q = await api.createQuotation(quotationBody(good({ lines: [line({ key: `${p.id}:`, productId: p.id, listPrice: p.price, quantity: 2 })] })));
    expect(q.totalAmount).toBe(p.price * 2);
    const again = await api.updateQuotation(q.id, quotationBody(formFromQuotation(q)));
    expect(again).toMatchObject({ id: q.id, version: 2, totalAmount: q.totalAmount });
    await expect(api.createQuotation(quotationBody(good({ lines: [line({ productId: p.id, offer: String(p.price + 1) })] })))).rejects.toMatchObject({ status: 400 });
    await expect(api.setAccountType('c1', accountTypeBody('personal', { legalName: '', tradeName: '', gstin: '' }, 'asked', 'enterprise'))).rejects.toMatchObject({ status: 409 });
    await api.deletePastSale('s1');
    await expect(api.deletePastSale('s1')).rejects.toMatchObject({ status: 409 });
  });
});

describe('past sale form (enter / correct)', () => {
  const { blankLine, offersDuplicate, pastSaleBody, pastSaleForm, pastSaleProblem, pastSaleViewer } = jest.requireActual('../src/lib/pastSale') as typeof import('../src/lib/pastSale');
  const filled = () => ({
    ...pastSaleForm(), saleDate: '2026-12-01', name: ' Vivek ', totalAmount: ' 6,000 ', paymentMethod: 'upi',
    lines: [{ key: 'a', product: null, name: ' Seat covers ', quantity: ' 1 ', price: ' 6500 ' }, blankLine('b')],
  });

  test('who chooses the salesman and sees all: RV web viewerOf', () => {
    expect(pastSaleViewer({ role: 'admin', staff: null })).toEqual({ manage: true, seesAll: true });
    expect(pastSaleViewer({ role: 'staff', staff: { team: 'accounts', teamLabel: '', isHead: false, canSell: false } })).toEqual({ manage: true, seesAll: true });
    expect(pastSaleViewer({ role: 'staff', staff: { team: 'sales', teamLabel: '', isHead: true, canSell: true } })).toEqual({ manage: false, seesAll: true });
    expect(pastSaleViewer({ role: 'staff', staff: { team: 'sales', teamLabel: '', isHead: false, canSell: true } })).toEqual({ manage: false, seesAll: false });
    expect(pastSaleViewer(null)).toEqual({ manage: false, seesAll: false });
  });

  test('what is missing is said before anything is sent', () => {
    expect(pastSaleProblem(pastSaleForm(), '2026-12-07')).toMatch(/date/);
    expect(pastSaleProblem({ ...filled(), saleDate: '2026-12-08' }, '2026-12-07')).toMatch(/future/);
    expect(pastSaleProblem({ ...filled(), name: ' ' }, '2026-12-07')).toMatch(/customer/);
    expect(pastSaleProblem({ ...filled(), lines: [blankLine('x')] }, '2026-12-07')).toMatch(/item/);
    expect(pastSaleProblem({ ...filled(), lines: [{ ...blankLine('x'), name: 'Mats' }] }, '2026-12-07')).toMatch(/price/);
    expect(pastSaleProblem({ ...filled(), totalAmount: '' }, '2026-12-07')).toMatch(/total/);
    expect(pastSaleProblem({ ...filled(), paymentMethod: '' }, '2026-12-07')).toMatch(/payment method/);
    expect(pastSaleProblem(filled(), '2026-12-07')).toBe('');
  });

  test('the body is RV web’s: amounts as typed (strings), empty lines dropped, nothing added up', () => {
    const body = pastSaleBody(filled(), { manage: false });
    expect(body).toEqual({
      saleDate: '2026-12-01', invoiceNo: '', customer: { name: 'Vivek', phone: '', email: '', city: '', state: '' }, business: { legalName: '', gstin: '' },
      vehicle: '', channel: '', items: [{ product: null, name: 'Seat covers', quantity: '1', price: '6500' }],
      discount: '', gstAmount: '', totalAmount: '6,000', paymentMethod: 'upi', notes: '',
    });
    expect(body).not.toHaveProperty('salesUserId');
    expect(body).not.toHaveProperty('version');
  });

  test('accounts send the salesman; a correction carries the version it was read at; a duplicate only after the server asks', () => {
    expect(pastSaleBody(filled(), { manage: true })).toMatchObject({ salesUserId: 'none' });
    expect(pastSaleBody({ ...filled(), salesUserId: 'u1' }, { manage: true, editing: true, version: 'v7' })).toMatchObject({ salesUserId: 'u1', version: 'v7' });
    expect(pastSaleBody(filled(), { manage: false, allowDuplicate: true })).toMatchObject({ allowDuplicate: true });
    expect(offersDuplicate('Already entered. If this is a different sale, save it anyway.', false)).toBe(true);
    expect(offersDuplicate('Already entered. If this is a different sale, save it anyway.', true)).toBe(false);
    expect(offersDuplicate('Someone changed this sale meanwhile.', false)).toBe(false);
  });

  test('a correction opens with exactly what the server saved', () => {
    const f = pastSaleForm({
      id: 's1', saleDate: '2026-11-30', invoiceNo: 'B-1', customer: { name: 'A', phone: '9', email: '', city: 'Kochi', state: '' }, business: { legalName: 'X', gstin: 'G' },
      vehicle: '', channel: 'store', items: [{ product: 'p1', name: 'Lamp', quantity: 2, price: 100 }], itemsTotal: 200, discount: 0, gstAmount: null, totalAmount: 200,
      amountMismatch: false, paymentMethod: 'cash', notes: '', soldBy: null, enteredBy: '', enteredAt: '', batchId: null, deleted: null, version: 'v1', can: { edit: true, delete: false, restore: false },
    });
    expect(f).toMatchObject({ saleDate: '2026-11-30', discount: '', gstAmount: '', totalAmount: '200', salesUserId: 'none', legalName: 'X', channel: 'store' });
    expect(f.lines).toEqual([{ key: 's0', product: 'p1', name: 'Lamp', quantity: '2', price: '100' }]);
  });

  test('requests: POST to create, PUT with the version to correct; the demo server refuses a stale version', async () => {
    const { http, calls } = fakeHttp();
    const api = createSalesApi(http);
    await api.createPastSale(pastSaleBody(filled(), { manage: false }));
    await api.updatePastSale('s/1', pastSaleBody(filled(), { manage: false, editing: true, version: 'v1' }));
    await api.pastSaleSellers().catch(() => undefined);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /staff/past-sales', 'PUT /staff/past-sales/s%2F1', 'GET /staff/past-sales/sellers']);
    expect(calls[1].body).toMatchObject({ version: 'v1' });

    const mock = createMockSalesApi({ quotation: async () => { throw new Error('unused'); } });
    await expect(mock.updatePastSale('s2', pastSaleBody(filled(), { manage: false, editing: true, version: 'old' }))).rejects.toThrow(/meanwhile/);
    const saved = await mock.updatePastSale('s2', pastSaleBody(filled(), { manage: false, editing: true, version: 'v1' }));
    expect(saved.sale.totalAmount).toBe(6000);
    expect(saved.warnings).toHaveLength(1);
  });
});

test('an earlier version says its total, discount, who changed it, and a cancelled order', () => {
  const r = { version: 1, totalAmount: 5000, discount: { percent: 8 }, savedAt: '2026-12-20T05:00:00Z', savedByName: 'Asha', wasAccepted: true };
  expect(revisionLine(r)).toMatch(/^v1 ₹5,000 \(discount 8%\) · had been accepted, its unpaid order was cancelled · changed .+ by Asha$/);
  expect(revisionLine({ ...r, discount: null, savedByName: null, wasAccepted: false })).toMatch(/^v1 ₹5,000 · changed [^·]+$/);
});
