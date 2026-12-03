/**
 * Pilot order #C969B00F (2 Dec 2026 review): the invoice for a full UPI payment
 * said "EMI" and called the tax "indicative". The payment row reaches the
 * invoice populated (a hydrated Mongoose document), where the unset nested
 * `methodDetails.emi` reads as `{}`, so these tests use real hydrated docs.
 *
 * Strings are captured as pdfkit is asked to draw them (see
 * shippingPaidOnDelivery.test.js for why).
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';

const mockOrderRepo = { findById: jest.fn(), save: jest.fn(), claimInvoiceEmail: jest.fn() };
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({ default: mockOrderRepo }));
jest.unstable_mockModule('../../../services/emailHandler.js', () => ({ default: { sendOrderConfirmation: jest.fn() } }));
jest.unstable_mockModule('../../../repositories/counterRepository.js', () => ({ default: { next: jest.fn().mockResolvedValue(59) } }));

const { generateInvoicePdf } = await import('../../../services/invoiceService.js');
const { default: Payment } = await import('../../../models/Payment.js');

const originalFetch = global.fetch;
beforeAll(() => { global.fetch = jest.fn().mockRejectedValue(new Error('network disabled in tests')); });
afterAll(() => { global.fetch = originalFetch; });

const payment = (paymentMethod, methodDetails) => Payment.hydrate({
  _id: new mongoose.Types.ObjectId(), paymentMethod, methodDetails, status: 'completed',
});

const order = (pay) => ({
  _id: '64b7f0c2a1b2c3d4e5f60718',
  status: 'confirmed',
  createdAt: new Date('2026-11-13T10:00:00Z'),
  items: [{ _id: 'a', name: 'Bosch Wiper Blade', price: 1458, quantity: 1 }],
  shippingAddress: {
    fullName: 'Asha Rao', phone: '9999999999', houseNumber: 'Flat 4B', addressLine1: '100 Feet Road, Indiranagar',
    city: 'Bengaluru', state: 'Karnataka', postalCode: '560038', country: 'India',
  },
  subtotal: 1458, tax: 222.41, discount: 0, shippingCost: 0, totalAmount: 1458,
  payment: pay,
  statusHistory: [],
});

const drawnFor = async (o) => {
  const originalText = PDFDocument.prototype.text;
  const drawn = [];
  PDFDocument.prototype.text = function patched(text, ...rest) {
    if (typeof text === 'string') drawn.push(text);
    return originalText.call(this, text, ...rest);
  };
  try {
    await generateInvoicePdf(o, null);
  } finally {
    PDFDocument.prototype.text = originalText;
  }
  return drawn;
};

const paymentLine = (drawn) => drawn[drawn.indexOf('Payment Method:') + 1];

describe('invoice payment method', () => {
  it('a full UPI payment prints "UPI", never EMI (the pilot order)', async () => {
    const drawn = await drawnFor(order(payment('upi', { rawMethod: 'upi' })));
    expect(paymentLine(drawn)).toBe('UPI');
    expect(drawn.join(' ')).not.toMatch(/\bEMI\b/);
  });

  it('a card payment prints the card, not EMI', async () => {
    const drawn = await drawnFor(order(payment('credit_card', { rawMethod: 'card', cardNetwork: 'Visa', cardLast4: '4242' })));
    expect(paymentLine(drawn)).toBe('Credit Card · Visa ••••4242');
    expect(drawn.join(' ')).not.toMatch(/\bEMI\b/);
  });

  it('a real EMI payment still prints the plan and the bank-interest note', async () => {
    const drawn = await drawnFor(order(payment('emi', { rawMethod: 'emi', emi: { kind: 'credit_card', issuer: 'HDFC', months: 6 } })));
    expect(paymentLine(drawn)).toBe('Credit Card EMI · HDFC · 6 months');
    expect(drawn.join(' ')).toMatch(/levied by your bank/);
  });
});

// Owner decision (Dec 2026): the website issues no invoices. The PDF is an ORDER SUMMARY.
describe('the PDF is an order summary, not an invoice', () => {
  it('title, order ID, payment method, address and the GST-invoice notice; no invoice no., GSTIN or tax row', async () => {
    const drawn = await drawnFor(order(payment('upi', { rawMethod: 'upi' })));
    const all = drawn.join(' | ');
    expect(drawn).toContain('ORDER SUMMARY');
    expect(drawn[drawn.indexOf('Order ID:') + 1]).toBe('AB-E5F60718');
    expect(paymentLine(drawn)).toBe('UPI');
    expect(all).toMatch(/100 Feet Road, Indiranagar/);
    expect(all).toContain('This is an order summary, not a tax invoice.');
    expect(all).toContain('Prices include GST. Your GST invoice will be emailed after dispatch.');
    expect(all).not.toMatch(/INVOICE\b|Invoice Number|Invoice Date|GSTIN|Tax included|GST included \(|indicative/);
    expect(all).not.toMatch(/222\.41/); // the tax amount is not printed
  });
});

describe('confirmation email', () => {
  it('order summary wording, real payment method, address; no invoice no. or tax row', async () => {
    const { orderConfirmationEmail } = await import('../../../utils/emailTemplates.js');
    const o = { ...order(null), invoiceNo: 59 }; // even an old order with a number does not show it
    const { subject, html, text } = orderConfirmationEmail({ order: o, paymentLabel: 'UPI' });
    for (const body of [html, text]) {
      expect(body).toContain('order summary is attached');
      expect(body).toContain('Prices include GST. Your GST invoice will be emailed after dispatch.');
      expect(body).toContain('UPI');
      expect(body).toContain('100 Feet Road, Indiranagar');
      expect(body).not.toMatch(/Invoice No|tax invoice is attached|GST included \(|Tax \(incl/i);
    }
    expect(subject).not.toMatch(/59|invoice/i);
  });

  it('leaves the payment line out when the method is unknown', async () => {
    const { orderConfirmationEmail } = await import('../../../utils/emailTemplates.js');
    const { text } = orderConfirmationEmail({ order: order(null) });
    expect(text).not.toContain('Paid by:');
  });
});
