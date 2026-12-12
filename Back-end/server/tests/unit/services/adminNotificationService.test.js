/**
 * Unit tests for adminNotificationService.
 * DB + provider are mocked; asserts recipient resolution, content, the
 * email-disabled skip, and the provider-failure throw (so BullMQ retries).
 */

import { jest } from '@jest/globals';

const mockReviewFindById = jest.fn();
const mockConsultFindById = jest.fn();
const mockOrderFindById = jest.fn();
const mockSendEmail = jest.fn();
const mockApplicationFindById = jest.fn();

/** Fake Mongoose query: chainable .populate(), awaitable to `result`. */
const query = (result) => ({
  populate() { return this; },
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

jest.unstable_mockModule('../../../repositories/reviewRepository.js', () => ({
  default: { findById: mockReviewFindById },
}));
jest.unstable_mockModule('../../../repositories/consultationRepository.js', () => ({
  default: { findById: mockConsultFindById },
}));
jest.unstable_mockModule('../../../repositories/jobApplicationRepository.js', () => ({
  default: { findById: mockApplicationFindById },
}));
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({
  default: { findById: mockOrderFindById },
}));
// Stubbed so the suite doesn't pull in pdfkit/cloudinary just for the order ref.
jest.unstable_mockModule('../../../services/invoiceService.js', () => ({
  orderNumber: (order) =>
    order.wpId ? `#${order.wpId}` : `#${order._id.toString().slice(-8).toUpperCase()}`,
}));
jest.unstable_mockModule('../../../services/emailHandler.js', () => ({
  default: { sendEmail: mockSendEmail },
}));
jest.unstable_mockModule('../../../config/company.js', () => ({
  default: { name: 'Autobacs India', email: 'support@autobacsindia.com' },
}));

const {
  emailAdminReviewAlert,
  emailAdminConsultationAlert,
  emailAdminOrderPlacedAlert,
  emailAdminOrderCancelledAlert,
  emailAdminRefundFailedAlert,
  emailAdminDuplicatePaymentAlert,
  emailAdminCareersAlert,
} = await import('../../../services/adminNotificationService.js');

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.ADMIN_NOTIFICATION_EMAIL;
  delete process.env.ADMIN_NOTIFICATION_EMAILS;
  delete process.env.CONSULTATION_NOTIFICATION_EMAILS;
  delete process.env.CAREERS_NOTIFICATION_EMAILS;
  delete process.env.CAREERS_FROM_EMAIL;
  process.env.FRONTEND_URL = 'https://autobacsindia.com';
});

describe('emailAdminReviewAlert', () => {
  const makeReview = (over = {}) => ({
    _id: 'rev1',
    rating: 4,
    title: 'Great fit',
    comment: 'Bolted right on.',
    isVerifiedPurchase: true,
    product: { _id: 'p1', name: 'Brake Pads', slug: 'brake-pads' },
    user: { _id: 'u1', name: 'Asha', email: 'asha@example.com' },
    ...over,
  });

  test('sends to the support inbox with product + rating in the subject', async () => {
    mockReviewFindById.mockReturnValue(query(makeReview()));
    mockSendEmail.mockResolvedValue({ success: true });

    const result = await emailAdminReviewAlert('rev1');

    expect(result).toEqual({ status: 'sent' });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.to).toBe('support@autobacsindia.com');
    expect(arg.subject).toContain('Brake Pads');
    expect(arg.subject).toContain('4');
    expect(arg.text).toContain('asha@example.com');
    expect(arg.html).toContain('/admin/reviews');
  });

  test('honours ADMIN_NOTIFICATION_EMAIL override', async () => {
    process.env.ADMIN_NOTIFICATION_EMAIL = 'ops@autobacsindia.com';
    mockReviewFindById.mockReturnValue(query(makeReview()));
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminReviewAlert('rev1');
    expect(mockSendEmail.mock.calls[0][0].to).toBe('ops@autobacsindia.com');
  });

  test('fans out to every recipient in ADMIN_NOTIFICATION_EMAILS (deduped)', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'support@autobacsindia.com, sales@autobacsindia.com , support@autobacsindia.com';
    mockReviewFindById.mockReturnValue(query(makeReview()));
    mockSendEmail.mockResolvedValue({ success: true });

    const result = await emailAdminReviewAlert('rev1');

    expect(result).toEqual({ status: 'sent' });
    expect(mockSendEmail).toHaveBeenCalledTimes(2); // deduped from 3
    expect(mockSendEmail.mock.calls.map((c) => c[0].to)).toEqual([
      'support@autobacsindia.com',
      'sales@autobacsindia.com',
    ]);
  });

  test('returns not-found when the review is missing', async () => {
    mockReviewFindById.mockReturnValue(query(null));
    expect(await emailAdminReviewAlert('missing')).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  test('skips without error when email is disabled (no retry storm)', async () => {
    mockReviewFindById.mockReturnValue(query(makeReview()));
    mockSendEmail.mockResolvedValue({ success: false, fallbackToConsole: true });

    expect(await emailAdminReviewAlert('rev1')).toEqual({ status: 'skipped-disabled' });
  });

  test('throws on a transient provider failure so BullMQ retries', async () => {
    mockReviewFindById.mockReturnValue(query(makeReview()));
    mockSendEmail.mockResolvedValue({ success: false, error: 'postmark down' });

    await expect(emailAdminReviewAlert('rev1')).rejects.toThrow(/postmark down/);
  });
});

describe('emailAdminConsultationAlert', () => {
  const makeConsult = (over = {}) => ({
    _id: 'c1',
    name: 'Ravi',
    whatsapp: '+91 98765 43210',
    city: 'Kochi',
    makeModel: 'Toyota Fortuner',
    vehicleNumber: 'KL07AB1234',
    upgrades: ['Suspension Setup', 'Wheels & Tyres'],
    usage: 'Highway',
    drivingStyle: 'Spirited',
    mode: 'In-Person',
    preferredDate: new Date('2026-07-10T00:00:00Z'),
    preferredTime: '11:00',
    notes: 'Weekend track use.',
    ...over,
  });

  test('sends with name + vehicle in the subject and a wa.me link in the HTML', async () => {
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: true });

    const result = await emailAdminConsultationAlert('c1');

    expect(result).toEqual({ status: 'sent' });
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.to).toBe('sales@autobacsindia.com');
    expect(arg.subject).toContain('Ravi');
    expect(arg.subject).toContain('Toyota Fortuner');
    expect(arg.text).toContain('Suspension Setup');
    expect(arg.html).toContain('https://wa.me/919876543210');
    expect(arg.html).toContain('/admin/consultation');
  });

  test('goes to sales@ by default, not the admin list', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'info@autobacsindia.com';
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminConsultationAlert('c1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['sales@autobacsindia.com']);
  });

  test('blank CONSULTATION_NOTIFICATION_EMAILS still means sales@', async () => {
    process.env.CONSULTATION_NOTIFICATION_EMAILS = '  ';
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminConsultationAlert('c1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['sales@autobacsindia.com']);
  });

  test('CONSULTATION_NOTIFICATION_EMAILS overrides it (trimmed, deduped)', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'info@autobacsindia.com';
    process.env.CONSULTATION_NOTIFICATION_EMAILS = ' leads@autobacsindia.com, owner@autobacsindia.com ,Leads@AutobacsIndia.com,';
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminConsultationAlert('c1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['leads@autobacsindia.com', 'owner@autobacsindia.com']);
  });

  test('never goes to the careers mailbox; if that empties the list, falls back to the admin list', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'info@autobacsindia.com';
    process.env.CAREERS_FROM_EMAIL = 'careers@autobacsindia.com';
    process.env.CONSULTATION_NOTIFICATION_EMAILS = 'careers@autobacsindia.com';
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminConsultationAlert('c1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['info@autobacsindia.com']);
  });

  test('a provider failure still throws, so the queue retries it', async () => {
    mockConsultFindById.mockResolvedValue(makeConsult());
    mockSendEmail.mockResolvedValue({ success: false, error: 'provider 500' });

    await expect(emailAdminConsultationAlert('c1')).rejects.toThrow(/consultation c1 → sales@autobacsindia.com/);
  });

  test('paid-order and review alerts still go to the admin list, not the consultation list', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'info@autobacsindia.com';
    process.env.CONSULTATION_NOTIFICATION_EMAILS = 'sales@autobacsindia.com';
    mockOrderFindById.mockResolvedValue(makeOrder());
    mockReviewFindById.mockReturnValue(query({
      _id: 'rev1', rating: 5, title: 'Good', comment: 'Fine', isVerifiedPurchase: false,
      product: { _id: 'p1', name: 'Brake Pads', slug: 'brake-pads' },
      user: { _id: 'u1', name: 'Asha', email: 'asha@example.com' },
    }));
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminOrderPlacedAlert('o1');
    await emailAdminReviewAlert('rev1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['info@autobacsindia.com', 'info@autobacsindia.com']);
  });

  test('returns not-found when the consultation is missing', async () => {
    mockConsultFindById.mockResolvedValue(null);
    expect(await emailAdminConsultationAlert('missing')).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

/** Order fixture. `_id` is long enough for the #xxxxxxxx order-number slice. */
const makeOrder = (over = {}) => ({
  _id: '64b7f1c2a9e4d3b100ff01ab',
  totalAmount: 12499.5,
  status: 'processing',
  paymentStatus: 'paid',
  items: [
    { name: 'Brake Pads', quantity: 2 },
    { name: 'Wiper Blade', quantity: 1 },
  ],
  shippingAddress: {
    fullName: 'Asha Menon',
    phone: '+91 98765 43210',
    city: 'Kochi',
    state: 'Kerala',
    postalCode: '682001',
  },
  user: { _id: 'u1', name: 'Asha', email: 'asha@example.com' },
  ...over,
});

describe('emailAdminOrderPlacedAlert', () => {
  test('alerts the support inbox with the order ref, total and items', async () => {
    mockOrderFindById.mockResolvedValue(makeOrder());
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminOrderPlacedAlert('o1')).toEqual({ status: 'sent' });

    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.to).toBe('support@autobacsindia.com');
    expect(arg.subject).toContain('#00FF01AB');
    expect(arg.subject).toContain('12,499.50');
    expect(arg.text).toContain('asha@example.com');
    expect(arg.text).toContain('Brake Pads × 2');
    expect(arg.text).toContain('Kochi, Kerala, 682001');
    expect(arg.html).toContain('/admin/orders/64b7f1c2a9e4d3b100ff01ab');
  });

  test('falls back to the shipping address when there is no user doc', async () => {
    mockOrderFindById.mockResolvedValue(makeOrder({ user: null, guestEmail: 'guest@example.com' }));
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminOrderPlacedAlert('o1');
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.text).toContain('Asha Menon');
    expect(arg.text).toContain('guest@example.com');
  });

  test('returns not-found when the order is missing', async () => {
    mockOrderFindById.mockResolvedValue(null);
    expect(await emailAdminOrderPlacedAlert('missing')).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('emailAdminOrderCancelledAlert', () => {
  const cancelled = (over = {}) =>
    makeOrder({
      status: 'cancelled',
      cancelledBy: 'customer',
      cancelledAt: new Date('2026-07-10T09:30:00Z'),
      cancellationReason: 'customer_request',
      ...over,
    });

  test('flags the pending refund in the subject and body when the order was paid', async () => {
    mockOrderFindById.mockResolvedValue(
      cancelled({
        refundDetails: { status: 'pending', amount: 12499.5, refundMethod: 'original_payment' },
      })
    );
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminOrderCancelledAlert('o1')).toEqual({ status: 'sent' });

    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.to).toBe('support@autobacsindia.com');
    expect(arg.subject).toContain('REFUND DUE');
    expect(arg.subject).toContain('12,499.50');
    expect(arg.subject).toContain('#00FF01AB');
    expect(arg.text).toContain('REFUND DUE: ₹12,499.50');
    // The stored code is shown as its label (config/cancellationReasons.js), not raw.
    expect(arg.text).toContain('Reason     : Customer asked for it');
    expect(arg.html).toContain('Process refund');
  });

  test('says nothing to refund when no payment was captured', async () => {
    mockOrderFindById.mockResolvedValue(cancelled({ paymentStatus: 'pending', refundDetails: undefined }));
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminOrderCancelledAlert('o1');
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.subject).not.toContain('REFUND DUE');
    expect(arg.subject).toContain('Order cancelled by customer');
    expect(arg.html).toContain('None — order was unpaid');
  });

  test('alerts on an admin-initiated cancel and names the actor', async () => {
    mockOrderFindById.mockResolvedValue(cancelled({ cancelledBy: 'admin', refundDetails: undefined }));
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminOrderCancelledAlert('o1')).toEqual({ status: 'sent' });
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.subject).toContain('Order cancelled by admin');
    expect(arg.text).toContain('Cancelled by: admin');
  });

  test.each(['system', undefined])('does not alert on a %s-initiated cancel', async (by) => {
    mockOrderFindById.mockResolvedValue(cancelled({ cancelledBy: by }));

    expect(await emailAdminOrderCancelledAlert('o1')).toEqual({ status: 'skipped-system-cancel' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  test('does not alert when the order is not actually cancelled', async () => {
    mockOrderFindById.mockResolvedValue(makeOrder({ cancelledBy: 'customer' }));

    expect(await emailAdminOrderCancelledAlert('o1')).toEqual({ status: 'skipped-not-cancelled' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  test('returns not-found when the order is missing', async () => {
    mockOrderFindById.mockResolvedValue(null);
    expect(await emailAdminOrderCancelledAlert('missing')).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('emailAdminRefundFailedAlert', () => {
  const failed = (over = {}) =>
    makeOrder({
      paymentStatus: 'paid',
      refundDetails: {
        status: 'failed',
        amount: 12499.5,
        refundMethod: 'original_payment',
        failureReason: 'insufficient balance',
        transactionId: 'rfnd_1',
      },
      ...over,
    });

  test('alerts support with the amount owed, gateway error and a retry link', async () => {
    mockOrderFindById.mockResolvedValue(failed());
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminRefundFailedAlert('o1')).toEqual({ status: 'sent' });

    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.to).toBe('support@autobacsindia.com');
    expect(arg.subject).toContain('REFUND FAILED');
    expect(arg.subject).toContain('12,499.50');
    expect(arg.text).toContain('insufficient balance');
    expect(arg.text).toContain('rfnd_1');
    expect(arg.html).toContain('Retry refund');
    expect(arg.html).toContain('/admin/orders/64b7f1c2a9e4d3b100ff01ab');
  });

  test('falls back to the order total and a generic reason when refund details are sparse', async () => {
    mockOrderFindById.mockResolvedValue(failed({ refundDetails: { status: 'failed' } }));
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminRefundFailedAlert('o1');
    const arg = mockSendEmail.mock.calls[0][0];
    expect(arg.subject).toContain('12,499.50'); // order total
    expect(arg.text).toContain('Unknown gateway error');
  });

  test('returns not-found when the order is missing', async () => {
    mockOrderFindById.mockResolvedValue(null);
    expect(await emailAdminRefundFailedAlert('missing')).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  test.each(['completed', 'processing', 'pending', undefined])(
    'does not alert when the refund is not in a failed state (%s) — no false "money owed" alarm',
    async (refundStatus) => {
      mockOrderFindById.mockResolvedValue(failed({ refundDetails: { status: refundStatus } }));

      expect(await emailAdminRefundFailedAlert('o1')).toEqual({ status: 'skipped-not-failed' });
      expect(mockSendEmail).not.toHaveBeenCalled();
    }
  );
});

describe('the careers mailbox: employment email only', () => {
  const application = {
    _id: 'app1', fullName: 'Nikhil R', roleTitle: 'Service Advisor', email: 'nikhil@example.com',
    phone: '9876500000', city: 'Kochi', howFound: 'LinkedIn', whatYouBring: 'Five years at a dealership',
  };

  test('store alerts skip the careers mailbox even when it is on the admin list', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'support@autobacsindia.com, Careers@AutobacsIndia.com';
    process.env.CAREERS_FROM_EMAIL = 'careers@autobacsindia.com';
    mockOrderFindById.mockResolvedValue(makeOrder());
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminOrderPlacedAlert('o1')).toEqual({ status: 'sent' });
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['support@autobacsindia.com']);
  });

  test('a new job application goes to the careers mailbox only, marked as careers mail', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'support@autobacsindia.com';
    process.env.CAREERS_NOTIFICATION_EMAILS = 'careers@autobacsindia.com, hr@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: true });

    expect(await emailAdminCareersAlert('app1')).toEqual({ status: 'sent' });
    const calls = mockSendEmail.mock.calls.map(([m]) => m);
    expect(calls.map((m) => m.to)).toEqual(['careers@autobacsindia.com', 'hr@autobacsindia.com']);
    expect(calls.every((m) => m.purpose === 'careers')).toBe(true);
    expect(calls[0].subject).toBe('New job application — Nikhil R (Service Advisor)');
  });

  test('replying to the application alert goes to the applicant (Reply-To)', async () => {
    process.env.CAREERS_NOTIFICATION_EMAILS = 'careers@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminCareersAlert('app1');
    expect(mockSendEmail.mock.calls[0][0].replyTo).toBe('nikhil@example.com');
  });

  test('no careers mailbox: the admin-inbox fallback alert also replies to the applicant', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'support@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminCareersAlert('app1');
    expect(mockSendEmail.mock.calls[0][0].replyTo).toBe('nikhil@example.com');
  });

  test('with only the careers sender set, the application alert goes there', async () => {
    process.env.CAREERS_FROM_EMAIL = 'careers@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminCareersAlert('app1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['careers@autobacsindia.com']);
  });

  test('no careers mailbox configured: the application alert goes to the admin inboxes, as before', async () => {
    process.env.ADMIN_NOTIFICATION_EMAILS = 'support@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: true });

    await emailAdminCareersAlert('app1');
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['support@autobacsindia.com']);
  });

  test('a careers alert the provider rejects still throws, so the queue retries it', async () => {
    process.env.CAREERS_NOTIFICATION_EMAILS = 'careers@autobacsindia.com';
    mockApplicationFindById.mockResolvedValue(application);
    mockSendEmail.mockResolvedValue({ success: false, error: 'Postmark 500' });

    await expect(emailAdminCareersAlert('app1')).rejects.toThrow(/careers application app1/);
  });
});


describe('emailAdminDuplicatePaymentAlert', () => {
  const charged = (over = {}) =>
    makeOrder({
      duplicateCaptures: [{ gatewayPaymentId: 'pay_extra', amount: 12499.5, method: 'upi' }],
      ...over,
    });

  test('tells admins which extra payment to refund and how much', async () => {
    mockOrderFindById.mockResolvedValue(charged());
    mockSendEmail.mockResolvedValue({ success: true });

    const result = await emailAdminDuplicatePaymentAlert({ orderId: 'o1', gatewayPaymentId: 'pay_extra' });

    expect(result).toEqual({ status: 'sent' });
    const msg = mockSendEmail.mock.calls[0][0];
    expect(msg.to).toBe('support@autobacsindia.com');
    expect(msg.subject).toMatch(/PAID TWICE/);
    expect(msg.text).toContain('pay_extra');
    expect(msg.text).toMatch(/NOT refunded automatically/);
  });

  test('a payment after cancellation says so (the order stays cancelled)', async () => {
    mockOrderFindById.mockResolvedValue(makeOrder({
      status: 'cancelled',
      duplicateCaptures: [{ gatewayPaymentId: 'pay_extra', amount: 999, method: 'upi', reason: 'order_cancelled' }],
    }));
    mockSendEmail.mockResolvedValue({ success: true });
    await emailAdminDuplicatePaymentAlert({ orderId: 'o1', gatewayPaymentId: 'pay_extra' });
    const msg = mockSendEmail.mock.calls[0][0];
    expect(msg.subject).toMatch(/PAID AFTER CANCELLATION/);
    expect(msg.text).toMatch(/already been cancelled/);
  });

  test('does nothing for a payment the order has not recorded as extra (stale job)', async () => {
    mockOrderFindById.mockResolvedValue(charged());
    const result = await emailAdminDuplicatePaymentAlert({ orderId: 'o1', gatewayPaymentId: 'pay_other' });
    expect(result).toEqual({ status: 'skipped-not-recorded' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  test('throws when the admin email fails, so the queue retries', async () => {
    mockOrderFindById.mockResolvedValue(charged());
    mockSendEmail.mockResolvedValue({ success: false, error: 'provider down' });
    await expect(emailAdminDuplicatePaymentAlert({ orderId: 'o1', gatewayPaymentId: 'pay_extra' }))
      .rejects.toThrow(/duplicate-capture o1/);
  });
});
