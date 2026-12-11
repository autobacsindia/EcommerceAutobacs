/**
 * One shipping rule (owner, 2026-12-11, pilot order #C969B00F): delivery is charged at
 * checkout or not at all — nothing is ever collected at the door. So an order with no
 * delivery fees and no shipping charge shows "₹0 (no delivery fee)" in the confirmation email
 * and the PDF order summary — never "paid on delivery" / "pay the courier" — and the
 * ₹ figure still prints on the rare order that carries a shipping charge. Display text
 * only: the totals are the order's own, unchanged.
 *
 * The PDF is checked by recording the strings pdfkit is asked to draw
 * (extracted PDF text is unreliable: pdfkit subsets its embedded font).
 */

import { jest } from '@jest/globals';
import PDFDocument from 'pdfkit';

const mockOrderRepo = { findById: jest.fn(), save: jest.fn(), claimInvoiceEmail: jest.fn() };
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({ default: mockOrderRepo }));
jest.unstable_mockModule('../../../services/emailHandler.js', () => ({ default: { sendOrderConfirmation: jest.fn() } }));
jest.unstable_mockModule('../../../repositories/counterRepository.js', () => ({ default: { next: jest.fn().mockResolvedValue(59) } }));

const { generateInvoicePdf } = await import('../../../services/invoiceService.js');
const { orderConfirmationEmail } = await import('../../../utils/emailTemplates.js');

const originalFetch = global.fetch;
beforeAll(() => { global.fetch = jest.fn().mockRejectedValue(new Error('network disabled in tests')); });
afterAll(() => { global.fetch = originalFetch; });

const order = (over = {}) => ({
  _id: '64b7f0c2a1b2c3d4e5f60718',
  status: 'confirmed',
  createdAt: new Date('2026-10-30T10:00:00Z'),
  items: [{ _id: 'a', name: 'Bosch Wiper Blade', price: 899, quantity: 1 }],
  shippingAddress: {
    fullName: 'Asha Rao', phone: '9999999999', addressLine1: '1 Test St',
    city: 'Kochi', state: 'KL', postalCode: '682001', country: 'India',
  },
  subtotal: 899, tax: 137.14, discount: 0, shippingCost: 0, totalAmount: 899,
  statusHistory: [],
  spinReward: null,
  ...over,
});

/** Every string the invoice draws, in order. */
const invoiceStrings = async (o) => {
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

const NEVER = /paid on delivery|pay(s)? (it )?(to )?the courier|to the courier|time of delivery|GPay|excl\. shipping|Excluding Shipping/i;

describe('confirmation email — order with no delivery fees and no shipping charge', () => {
  it('shows "₹0.00 (no delivery fee)" and a plain "Total Paid", never "pay the courier"', () => {
    const { text, html } = orderConfirmationEmail({ order: order(), company: { name: 'Autobacs India' } });
    expect(text).toMatch(/Shipping: ₹0\.00 \(no delivery fee\)/);
    expect(text).toMatch(/Total Paid: ₹899\.00/);
    expect(html).toContain('₹0.00 (no delivery fee)');
    for (const out of [text, html]) expect(out).not.toMatch(NEVER);
  });

  it('still prints the amount when an order carries a shipping charge', () => {
    const { text } = orderConfirmationEmail({
      order: order({ shippingCost: 150, totalAmount: 1049 }),
      company: { name: 'Autobacs India' },
    });
    expect(text).toMatch(/Shipping: ₹150\.00/);
    expect(text).toMatch(/Total Paid: ₹1,049\.00/);
    expect(text).not.toMatch(NEVER);
    expect(text).not.toContain('no delivery fee');
  });
});

describe('PDF order summary', () => {
  it('shows shipping as ₹0.00 (no delivery fee) and the total unchanged, with no door-payment note', async () => {
    const drawn = await invoiceStrings(order());
    const label = drawn.indexOf('Shipping:');
    expect(label).toBeGreaterThan(-1);
    expect(drawn[label + 1]).toMatch(/0\.00 \(no delivery fee\)$/);
    const total = drawn.indexOf('Total:');
    expect(total).toBeGreaterThan(-1);
    expect(drawn[total + 1]).toMatch(/899\.00/);
    expect(drawn.join(' ')).not.toMatch(NEVER);
  });

  it('still prints the amount when an order carries a shipping charge', async () => {
    const drawn = await invoiceStrings(order({ shippingCost: 150, totalAmount: 1049 }));
    const label = drawn.indexOf('Shipping:');
    expect(drawn[label + 1]).toMatch(/150\.00/);
    expect(drawn.join(' ')).not.toMatch(NEVER);
  });
});
