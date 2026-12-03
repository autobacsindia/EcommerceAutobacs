/**
 * Pilot order #C969B00F review (2 Dec 2026): "the customer couldn't find the order ID".
 * Every customer order email now leads with the same "Order ID: AB-XXXXXXXX".
 */
import { customerOrderRef } from '../../../utils/invoiceFormat.js';
import {
  orderConfirmationEmail, orderStatusEmail, deliveryUpdateEmail, reviewRequestEmail,
} from '../../../utils/emailTemplates.js';
import { orderProgressEmail, PROGRESS_EMAIL_KINDS } from '../../../utils/orderProgressEmail.js';

const ID = '64b7f0c2a1b2c3d4c969b00f';
const REF = 'AB-C969B00F';

const order = {
  _id: ID,
  invoiceNo: 59,
  status: 'shipped',
  createdAt: new Date('2026-11-13T10:00:00Z'),
  items: [{ _id: 'a', name: 'Bosch Wiper Blade', price: 1458, quantity: 1 }],
  shippingAddress: { fullName: 'Asha Rao', houseNumber: 'Flat 4B', addressLine1: '100 Feet Road', city: 'Bengaluru', state: 'KA', postalCode: '560038' },
  subtotal: 1458, tax: 222.41, discount: 0, shippingCost: 0, totalAmount: 1458,
  statusHistory: [], shipments: [],
};

/** The order ID sits in the header, before the greeting. */
const leadsWithId = (html) => {
  const id = html.indexOf(`Order ID: <strong style="color:#fff;letter-spacing:.04em;">${REF}</strong>`);
  expect(id).toBeGreaterThan(-1);
  expect(id).toBeLessThan(html.indexOf('Hi '));
};

describe('customerOrderRef', () => {
  it('formats a doc, a populated ref or a bare id the same way', () => {
    expect(customerOrderRef(order)).toBe(REF);
    expect(customerOrderRef({ _id: ID })).toBe(REF);
    expect(customerOrderRef(ID)).toBe(REF);
  });

  it('is empty for anything that is not an order id', () => {
    expect(customerOrderRef(null)).toBe('');
    expect(customerOrderRef(undefined)).toBe('');
    expect(customerOrderRef({ orderNumber: 'AB-1001' })).toBe('');
    expect(customerOrderRef('not-an-id')).toBe('');
  });
});

describe('every customer order email leads with the order ID', () => {
  it('order confirmation (also the invoice email): subject + header, invoice no. still shown', () => {
    const { subject, text, html } = orderConfirmationEmail({ order });
    expect(subject).toBe(`Order confirmed — ${REF}`);
    expect(text.trim().startsWith(`Order ID: ${REF}`)).toBe(true);
    leadsWithId(html);
    expect(html).toContain('Invoice No: <strong>59</strong>');
  });

  it.each(['shipped', 'out_for_delivery', 'delivered', 'cancelled', 'refunded'])('status email: %s', (status) => {
    const { subject, html } = orderStatusEmail({ order: { ...order, status }, status });
    expect(subject).toContain(REF);
    leadsWithId(html);
  });

  it('delivery update email', () => {
    const { html } = deliveryUpdateEmail({ order, details: { courierName: 'DTDC', trackingNumber: 'D1234567' } });
    leadsWithId(html);
  });

  it('review request email', () => {
    const { html } = reviewRequestEmail({ order, products: [] });
    leadsWithId(html);
  });

  it.each(PROGRESS_EMAIL_KINDS)('progress email: %s', (kind) => {
    const { html } = orderProgressEmail({ order, kind });
    leadsWithId(html);
  });
});
