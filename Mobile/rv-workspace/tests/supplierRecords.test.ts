/** Suppliers owe us, a supplier's city and credit, and emailing an uploaded GST invoice. */
import { ApiError, type Http } from '../src/api/http';
import { createDeskApi } from '../src/api/desk';
import { createMoneyApi } from '../src/api/money';
import { listRow, queuePaths, type SupplierRow } from '../src/api/queues';
import type { SupplierFull } from '../src/api/supply';
import { canSendGst, gstEmailLine } from '../src/lib/gstInvoice';
import { filterQuery, listFilters } from '../src/lib/listFilters';
import { EMPTY_SUPPLIER, supplierBody, supplierToInput } from '../src/lib/supply';

test('suppliers owe us: search, kind, sort, one supplier and the next page', () => {
  const q = filterQuery(listFilters.suppliersOwe(), { sort: 'amount_desc', kind: 'refund' }, ' CN-88 ');
  expect(queuePaths.suppliersOwe('c1', { ...q, supplier: 'A & B' })).toBe('/staff/returns/suppliers-owe-us?q=CN-88&sort=amount_desc&kind=refund&supplier=A+%26+B&cursor=c1');
});

test('the city goes back only when the server sent one or somebody picked one', () => {
  const saved = { ...EMPTY_SUPPLIER, name: 'Demo', payment: { ...EMPTY_SUPPLIER.payment, accountMasked: '' } } as SupplierFull;
  expect(supplierBody(supplierToInput(saved), 'ifsc')).not.toHaveProperty('shipsFromCity');
  expect(supplierBody(supplierToInput({ ...saved, shipsFromCity: 'Kochi' }), 'ifsc').shipsFromCity).toBe('Kochi');
  // Cleared on purpose is a real change, so the empty city is sent.
  expect(supplierBody({ ...supplierToInput({ ...saved, shipsFromCity: 'Kochi' }), shipsFromCity: '' }, 'ifsc').shipsFromCity).toBe('');
  expect(listRow({ id: 's', name: 'x', active: true, shipsFromCity: 'Pune' } as SupplierRow).shipsFromCity).toBe('Pune');
});

test("one supplier's credit is read page by page", async () => {
  const calls: string[] = [];
  const api = createMoneyApi({ http: { get: async (p: string) => { calls.push(p); return { entries: [], nextAfter: null }; } } } as never);
  await api.supplierCredit('s1');
  await api.supplierCredit('s1', 'c1');
  expect(calls).toEqual(['/suppliers/s1/credit', '/suppliers/s1/credit?after=c1']);
});

test('GST email: what the row says, and who gets a button', () => {
  expect(gstEmailLine({ lastSendFailed: true, sendError: 'mailbox full', hasEmail: true })).toEqual({ text: 'Email not sent (mailbox full)', bad: true });
  expect(gstEmailLine({ sending: true, lastSendFailed: true }).text).toBe('Sending the email…');
  expect(gstEmailLine({ hasEmail: false }).text).toMatch(/WhatsApp/);
  expect([{ hasEmail: true }, { hasEmail: true, sending: true }, { hasEmail: false }, {}].map(canSendGst)).toEqual([true, false, false, false]);
});

test('GST email: a repeat names the same send count, so it stays one email; a refusal is passed on', async () => {
  const bodies: unknown[] = [];
  const http = { post: async (path: string, body: unknown) => { bodies.push([path, body]); if (bodies.length > 2) throw new ApiError('Upload the invoice first.', 409); return { invoice: {} }; } } as unknown as Http;
  const api = createDeskApi({ http, isWeb: false } as never);
  const input = { expectedSends: 1, confirmResend: false };
  await api.gstSend('o1', input);
  await api.gstSend('o1', input);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toEqual(['/gst-invoices/orders/o1/send', input]);
  await expect(api.gstSend('o1', input)).rejects.toThrow('Upload the invoice first.');
});
