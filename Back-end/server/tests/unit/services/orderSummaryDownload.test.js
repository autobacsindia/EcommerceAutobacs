/**
 * The downloadable summary is rendered by the SAME builder the paid-order email
 * attaches (invoiceService.generateInvoicePdf), from the order's own snapshot.
 */
import { jest } from '@jest/globals';

const mockGenerate = jest.fn();
const mockFindByOrder = jest.fn();

jest.unstable_mockModule('../../../services/invoiceService.js', () => ({
  generateInvoicePdf: mockGenerate,
  summaryFileName: (o) => `order-summary-AB-${String(o._id).slice(-8).toUpperCase()}.pdf`,
}));
jest.unstable_mockModule('../../../repositories/orderExtraChargeRepository.js', () => ({ default: { findByOrder: mockFindByOrder } }));

const { buildOrderSummaryDownload, summaryAvailable } = await import('../../../services/orderSummaryDownload.js');

const order = (over = {}) => ({
  _id: '64b7f0c2a1b2c3d4c969b00f',
  paymentStatus: 'paid',
  user: { _id: 'u1', name: 'Buyer', email: 'b@example.com' },
  items: [{ _id: 'l1', name: 'Snorkel (as ordered)', price: 30000, quantity: 1, product: { price: 99999 } }],
  subtotal: 30000,
  totalAmount: 30000,
  ...over,
});

beforeEach(() => {
  mockGenerate.mockReset().mockResolvedValue(Buffer.from('%PDF-1.3 summary'));
  mockFindByOrder.mockReset().mockResolvedValue([]);
});

it('renders with the email builder, from the order snapshot, and names the file like the email attachment', async () => {
  const o = order();
  const { pdf, filename } = await buildOrderSummaryDownload(o);
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  const [rendered, user] = mockGenerate.mock.calls[0];
  // The snapshot line price, never the live product price.
  expect(rendered.items[0]).toMatchObject({ name: 'Snorkel (as ordered)', price: 30000 });
  expect(rendered.totalAmount).toBe(30000);
  expect(user).toEqual(o.user);
  expect(pdf.toString()).toBe('%PDF-1.3 summary');
  expect(filename).toBe('order-summary-AB-C969B00F.pdf');
});

it('passes no user for a guest order', async () => {
  await buildOrderSummaryDownload(order({ user: null }));
  expect(mockGenerate.mock.calls[0][1]).toBeNull();
});

it('is available only once paid (refunded orders were paid)', () => {
  expect(summaryAvailable({ paymentStatus: 'paid' })).toBe(true);
  expect(summaryAvailable({ paymentStatus: 'refunded' })).toBe(true);
  for (const s of ['pending', 'failed', 'partially_paid', undefined]) expect(summaryAvailable({ paymentStatus: s })).toBe(false);
});
