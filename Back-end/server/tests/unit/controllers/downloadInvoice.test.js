import { jest } from '@jest/globals';

const mockOrderRepo = { findById: jest.fn(), save: jest.fn().mockResolvedValue(true) };
const mockExtraRepo = { findByOrder: jest.fn().mockResolvedValue([]) };
const mockInvoiceSvc = {
  generateInvoicePdf: jest.fn(),
  summaryFileName: jest.fn((o) => `order-summary-AB-${String(o._id).slice(-8).toUpperCase()}.pdf`),
  // Must never be called any more: the website issues no invoices (owner decision, Dec 2026).
  assignInvoiceNumber: jest.fn(),
};

jest.unstable_mockModule('../../../services/orderExtraChargeService.js', () => ({ forCustomer: async () => ({ extras: [], totals: { extrasPaid: 0, finalAmount: 0 } }), customerReceipt: async () => null }));
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({ default: mockOrderRepo }));
// The summary shows a price change the customer paid outside the website (#832), so the
// controller reads the order's extra charges. No database here: stub the lookup.
jest.unstable_mockModule('../../../repositories/orderExtraChargeRepository.js', () => ({ default: mockExtraRepo }));
jest.unstable_mockModule('../../../services/invoiceService.js', () => ({
  generateInvoicePdf: mockInvoiceSvc.generateInvoicePdf,
  summaryFileName: mockInvoiceSvc.summaryFileName,
  assignInvoiceNumber: mockInvoiceSvc.assignInvoiceNumber,
  // shipmentService → payLaterService imports this formatter, so the graph needs it.
  orderNumber: (o) => `#${String(o._id).slice(-8).toUpperCase()}`,
}));
// Avoid loading unrelated heavy deps pulled in by the controller module.
jest.unstable_mockModule('../../../repositories/userRepository.js', () => ({ default: {} }));
jest.unstable_mockModule('../../../services/orderService.js', () => ({ default: {} }));
jest.unstable_mockModule('../../../services/orderStatusService.js', () => ({ default: {} }));
// orderController imports the named carrier constants alongside the default, so the mock
// has to provide them too or the module fails to link.
jest.unstable_mockModule('../../../services/orderTrackingService.js', () => ({
  default: {},
  OTHER_CARRIER_CODE: 'OTHER',
  MAX_CUSTOM_CARRIER_NAME: 60,
}));
// The module mock must cover EVERY named export the controller graph imports, not just
// the one this test cares about: orderController now also pulls `enqueueNotification`
// (via offlineRefundService), and a missing name is a hard module-resolution error.
jest.unstable_mockModule('../../../queue/queues.js', () => ({
  getNotificationsQueue: jest.fn(),
  getOrderQueue: jest.fn(),
  enqueueNotification: jest.fn(),
}));

const { downloadInvoice } = await import('../../../controllers/orderController.js');

const makeRes = () => {
  const res = {};
  res.statusCode = 200;
  res.headers = {};
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  res.setHeader = jest.fn((k, v) => { res.headers[k] = v; });
  res.send = jest.fn((b) => { res.sent = b; return res; });
  return res;
};

const paidOrder = (over = {}) => ({
  _id: 'abcdef1234567890',
  status: 'processing',
  paymentStatus: 'paid', // invoices are gated on the payment axis now
  user: { _id: 'user-1', name: 'Buyer', email: 'buyer@example.com' },
  ...over,
});

describe('orderController.downloadInvoice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInvoiceSvc.generateInvoicePdf.mockResolvedValue(Buffer.from('%PDF-1.3 test'));
    mockExtraRepo.findByOrder.mockResolvedValue([]);
    mockInvoiceSvc.summaryFileName.mockImplementation((o) => `order-summary-AB-${String(o._id).slice(-8).toUpperCase()}.pdf`);
  });

  test('404 when the order does not exist', async () => {
    mockOrderRepo.findById.mockResolvedValue(null);
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'user-1', role: 'user' } }, res);
    expect(res.statusCode).toBe(404);
    expect(mockInvoiceSvc.generateInvoicePdf).not.toHaveBeenCalled();
  });

  test('403 when the requester is neither owner nor admin', async () => {
    mockOrderRepo.findById.mockResolvedValue(paidOrder());
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'someone-else', role: 'user' } }, res);
    expect(res.statusCode).toBe(403);
    expect(mockInvoiceSvc.generateInvoicePdf).not.toHaveBeenCalled();
  });

  test('409 when the order is still unpaid (no order summary yet)', async () => {
    mockOrderRepo.findById.mockResolvedValue(paidOrder({ status: 'awaiting_payment', paymentStatus: 'pending' }));
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'user-1', role: 'user' } }, res);
    expect(res.statusCode).toBe(409);
    expect(mockInvoiceSvc.generateInvoicePdf).not.toHaveBeenCalled();
  });

  test('streams the order summary to the owner; no invoice number is assigned or saved', async () => {
    mockOrderRepo.findById.mockResolvedValue(paidOrder());
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'user-1', role: 'user' } }, res);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(mockInvoiceSvc.assignInvoiceNumber).not.toHaveBeenCalled();
    // No price change on the order → the summary is drawn from the order exactly as stored.
    expect(mockExtraRepo.findByOrder).toHaveBeenCalledWith('abcdef1234567890');
    expect(mockInvoiceSvc.generateInvoicePdf.mock.calls[0][0]).toMatchObject({ _id: 'abcdef1234567890', paymentStatus: 'paid' });
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
    expect(res.headers['Content-Disposition']).toContain('order-summary-AB-34567890.pdf');
    expect(Buffer.isBuffer(res.sent)).toBe(true);
  });

  test('an old order that has an invoice number still downloads as an order summary', async () => {
    mockOrderRepo.findById.mockResolvedValue(paidOrder({ invoiceNo: 42 }));
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'user-1', role: 'user' } }, res);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
    expect(res.headers['Content-Disposition']).toContain('order-summary-');
    expect(res.headers['Content-Disposition']).not.toContain('invoice');
  });

  test('streams the PDF to an admin for any order', async () => {
    mockOrderRepo.findById.mockResolvedValue(paidOrder({ user: { _id: 'other', name: 'X' } }));
    const res = makeRes();
    await downloadInvoice({ params: { id: 'x' }, user: { id: 'admin-9', role: 'admin' } }, res);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.sent).toBeDefined();
  });
});
