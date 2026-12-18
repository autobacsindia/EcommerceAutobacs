/**
 * Unit tests for reviewRequestService.emailReviewRequest.
 * DB + provider are mocked; asserts guards (status/user/idempotency), product
 * de-duplication + slug filtering, and reviewRequestedAt marking.
 */

import { jest } from '@jest/globals';

const mockFindById = jest.fn();
const mockSave = jest.fn();
const mockSendReview = jest.fn();

jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({
  default: { findById: mockFindById, save: mockSave },
}));

jest.unstable_mockModule('../../../services/emailHandler.js', () => ({
  default: { sendReviewRequest: mockSendReview },
}));

const { emailReviewRequest } = await import('../../../services/reviewRequestService.js');

const makeOrder = (over = {}) => ({
  _id: 'order123',
  status: 'delivered',
  user: { name: 'Asha', email: 'asha@example.com' },
  reviewRequestedAt: null,
  items: [
    { product: { _id: 'p1', name: 'Wax', slug: 'wax', images: [{ url: 'http://img/wax.jpg' }] }, quantity: 1 },
  ],
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  // Review emails are off by default; the existing cases exercise the "on" path.
  process.env.REVIEW_REQUEST_EMAILS = 'on';
  process.env.REVIEW_LINK_SECRET = 'test-review-link-secret';
  process.env.FRONTEND_URL = 'https://shop.test';
});

afterAll(() => {
  delete process.env.REVIEW_REQUEST_EMAILS;
  delete process.env.REVIEW_LINK_SECRET;
  delete process.env.FRONTEND_URL;
});

const SIGNED = expect.stringMatching(/^https:\/\/shop\.test\/review\/[\w-]+\.[\w-]+$/);

describe('emailReviewRequest', () => {
  test('sends, builds product list, and marks reviewRequestedAt on success', async () => {
    const order = makeOrder();
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: true });

    const result = await emailReviewRequest('order123');

    expect(result).toEqual({ status: 'sent' });
    expect(mockSendReview).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'asha@example.com',
        products: [{ name: 'Wax', slug: 'wax', image: 'http://img/wax.jpg', reviewUrl: SIGNED }],
      })
    );
    expect(order.reviewRequestedAt).toBeInstanceOf(Date);
    expect(order.reviewRequestOutcome).toBe('sent');
    expect(mockSave).toHaveBeenCalledWith(order);
  });

  test('dedupes by product id and skips items with no slug / deleted product', async () => {
    const order = makeOrder({
      items: [
        { product: { _id: 'p1', name: 'Wax', slug: 'wax', images: [] }, quantity: 1 },
        { product: { _id: 'p1', name: 'Wax', slug: 'wax', images: [] }, quantity: 2 }, // dup
        { product: { _id: 'p2', name: 'NoSlug' /* no slug */ }, quantity: 1 },
        { product: null, name: 'Deleted', quantity: 1 }, // deleted product
      ],
    });
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: true });

    await emailReviewRequest('order123');

    expect(mockSendReview).toHaveBeenCalledWith(
      expect.objectContaining({ products: [{ name: 'Wax', slug: 'wax', image: '', reviewUrl: SIGNED }] })
    );
  });

  test('returns not-found when the order is missing', async () => {
    mockFindById.mockResolvedValue(null);
    expect(await emailReviewRequest('missing')).toEqual({ status: 'not-found' });
    expect(mockSendReview).not.toHaveBeenCalled();
  });

  test('is idempotent — skips if reviewRequestedAt already set', async () => {
    mockFindById.mockResolvedValue(makeOrder({ reviewRequestedAt: new Date() }));
    expect(await emailReviewRequest('order123')).toEqual({ status: 'skipped' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });

  test('skips when the order is no longer delivered (refunded within the window)', async () => {
    mockFindById.mockResolvedValue(makeOrder({ status: 'refunded' }));
    expect(await emailReviewRequest('order123')).toEqual({ status: 'not-delivered' });
    expect(mockSendReview).not.toHaveBeenCalled();
  });

  test('a phone-only customer (placeholder .invalid address) is marked done, not retried forever', async () => {
    // Regression (2026-12-18): emailHandler refuses `.invalid`, the send "failed", the
    // job threw on every retry and the order was never marked — 10 of 13 missed orders.
    const order = makeOrder({ user: { name: 'Ravi', email: 'm9845012345@phone.autobacs.invalid' }, guestEmail: 'm9845012345@phone.autobacs.invalid' });
    mockFindById.mockResolvedValue(order);

    expect(await emailReviewRequest('order123')).toEqual({ status: 'no-email' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(order.reviewRequestedAt).toBeInstanceOf(Date);
    expect(order.reviewRequestOutcome).toBe('no-email');
    expect(mockSave).toHaveBeenCalledWith(order);
  });

  test('an order with no address at all is marked no-email', async () => {
    const order = makeOrder({ user: null });
    mockFindById.mockResolvedValue(order);

    expect(await emailReviewRequest('order123')).toEqual({ status: 'no-email' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(order.reviewRequestOutcome).toBe('no-email');
  });

  test('a guest order with a real address IS asked (the signed links need no account)', async () => {
    const order = makeOrder({ user: null, guestEmail: 'guest@example.com' });
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: true });

    expect(await emailReviewRequest('order123')).toEqual({ status: 'sent' });
    expect(mockSendReview).toHaveBeenCalledWith(expect.objectContaining({ to: 'guest@example.com', user: null }));
  });

  test('writes to the address the customer chose at checkout', async () => {
    const order = makeOrder({ updatesEmail: 'work@example.com' });
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: true });

    await emailReviewRequest('order123');
    expect(mockSendReview).toHaveBeenCalledWith(expect.objectContaining({ to: 'work@example.com' }));
  });

  test('opted out of email: marked opted-out, nothing sent', async () => {
    const order = makeOrder({ emailUpdatesOptIn: false });
    mockFindById.mockResolvedValue(order);

    expect(await emailReviewRequest('order123')).toEqual({ status: 'opted-out' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(order.reviewRequestOutcome).toBe('opted-out');
  });

  test('without a signing secret the email falls back to the product-page link', async () => {
    delete process.env.REVIEW_LINK_SECRET;
    const saved = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    const order = makeOrder();
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: true });

    await emailReviewRequest('order123');
    expect(mockSendReview.mock.calls[0][0].products[0].reviewUrl).toBeNull();
    if (saved !== undefined) process.env.JWT_SECRET = saved;
  });

  test('marks done and skips send when no products are reviewable', async () => {
    const order = makeOrder({ items: [{ product: null, name: 'Deleted', quantity: 1 }] });
    mockFindById.mockResolvedValue(order);

    const result = await emailReviewRequest('order123');

    expect(result).toEqual({ status: 'skipped' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(order.reviewRequestedAt).toBeInstanceOf(Date);
    expect(order.reviewRequestOutcome).toBe('nothing-to-review');
    expect(mockSave).toHaveBeenCalledWith(order);
  });

  test('does NOT mark and throws when the provider fails (so BullMQ retries)', async () => {
    const order = makeOrder();
    mockFindById.mockResolvedValue(order);
    mockSendReview.mockResolvedValue({ success: false, error: 'postmark down' });

    await expect(emailReviewRequest('order123')).rejects.toThrow(/postmark down/);
    expect(order.reviewRequestedAt).toBeNull();
    expect(mockSave).not.toHaveBeenCalled();
  });

  test('sends nothing while REVIEW_REQUEST_EMAILS is not "on" — even for a job queued before the switch', async () => {
    delete process.env.REVIEW_REQUEST_EMAILS;
    const order = makeOrder();
    mockFindById.mockResolvedValue(order);

    expect(await emailReviewRequest('order123')).toEqual({ status: 'disabled' });
    expect(mockSendReview).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });
});
