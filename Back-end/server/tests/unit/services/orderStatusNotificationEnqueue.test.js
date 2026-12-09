/**
 * Unit tests for orderStatusService._enqueueStatusNotification — verifies only the
 * Core-4 fulfillment statuses enqueue a customer email, and payment-driven statuses do not.
 */

import { jest } from '@jest/globals';

const mockNotificationsAdd = jest.fn().mockResolvedValue(undefined);
const mockOrderAdd = jest.fn().mockResolvedValue(undefined);

jest.unstable_mockModule('../../../queue/queues.js', () => ({
  getNotificationsQueue: () => ({ add: mockNotificationsAdd }),
  getOrderQueue: () => ({ add: mockOrderAdd }),
}));

const { OrderStatusService } = await import('../../../services/orderStatusService.js');

// The enqueue is gated on REDIS_URL being set, and reads it at CALL time — so set it
// AFTER the import above, never before.
//
// orderStatusService pulls in spinService -> cacheService -> services/redisClient.js,
// which constructs its ioredis client at MODULE LOAD gated on process.env.REDIS_URL.
// Setting the variable first therefore dialled a real socket at localhost:6379 with
// nothing listening; the rejected pending commands surfaced as bare
// "Connection is closed." attributed to whichever test was running - all 20 here,
// plus "Test suite failed to run", with no assertion ever evaluated.
const ORIGINAL_REDIS_URL = process.env.REDIS_URL;
process.env.REDIS_URL = 'redis://localhost:6379';
const service = new OrderStatusService();

beforeEach(() => {
  // mockReset clears calls AND implementation, so re-apply the resolved value
  // (the service calls `.add(...).catch(...)`, so add must return a promise).
  mockNotificationsAdd.mockReset().mockResolvedValue(undefined);
  mockOrderAdd.mockReset().mockResolvedValue(undefined);
});

afterAll(() => {
  // Restore so we don't leak REDIS_URL into other suites in the same worker.
  if (ORIGINAL_REDIS_URL === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = ORIGINAL_REDIS_URL;
});

describe('_enqueueStatusNotification', () => {
  // Core-4 = the fulfillment statuses that email the customer on transition. Note
  // `refunded` is NOT here: it's a payment-axis outcome delivered via the Razorpay
  // refund webhook (see razorpayService.applyRefundWebhook / refundWebhook.test.js),
  // not a fulfillment-status transition.
  test.each(['shipped', 'delivered', 'cancelled'])(
    'enqueues send-order-status-email for notified status %s',
    (status) => {
      service._enqueueStatusNotification('order123', status);
      expect(mockNotificationsAdd).toHaveBeenCalledWith('send-order-status-email', {
        orderId: 'order123',
        status,
      });
    }
  );

  // `returned` is silent: the returns flow emails every step and its refund email
  // closes the loop, so "Return completed" only repeated it (owner decision 2026-11).
  test.each(['confirmed', 'processing', 'pending', 'failed', 'returned'])(
    'does NOT enqueue an email for non-notified status %s',
    (status) => {
      service._enqueueStatusNotification('order123', status);
      expect(mockNotificationsAdd).not.toHaveBeenCalled();
    }
  );

  test('delivered does NOT enqueue a review request while review emails are off (the default)', () => {
    delete process.env.REVIEW_REQUEST_EMAILS;
    const savedMode = process.env.WHATSAPP_MODE;
    delete process.env.WHATSAPP_MODE; // unset = shadow: the WhatsApp twin is queued, nothing is sent
    service._enqueueStatusNotification('order123', 'delivered');
    if (savedMode !== undefined) process.env.WHATSAPP_MODE = savedMode;

    // Exactly the status email and its two twins — the app notification (#720) and the
    // WhatsApp message (#835) — and nothing else: no review request.
    expect(mockNotificationsAdd.mock.calls.map((c) => c[0]).sort()).toEqual([
      'send-order-push',
      'send-order-status-email',
      'send-order-whatsapp',
    ]);
    expect(mockNotificationsAdd).toHaveBeenCalledWith('send-order-status-email', {
      orderId: 'order123',
      status: 'delivered',
    });
  });

  test('delivered ALSO enqueues a delayed send-review-request job when REVIEW_REQUEST_EMAILS=on', () => {
    process.env.REVIEW_REQUEST_EMAILS = 'on';
    service._enqueueStatusNotification('order123', 'delivered');
    delete process.env.REVIEW_REQUEST_EMAILS;

    expect(mockNotificationsAdd).toHaveBeenCalledWith('send-order-status-email', {
      orderId: 'order123',
      status: 'delivered',
    });
    expect(mockNotificationsAdd).toHaveBeenCalledWith(
      'send-review-request',
      { orderId: 'order123' },
      expect.objectContaining({ delay: expect.any(Number) })
    );
  });

  test.each(['shipped', 'cancelled', 'returned'])(
    'non-delivered status %s does NOT enqueue a review request',
    (status) => {
      service._enqueueStatusNotification('order123', status);
      expect(mockNotificationsAdd).not.toHaveBeenCalledWith(
        'send-review-request',
        expect.anything(),
        expect.anything()
      );
    }
  );
});

describe('_enqueueAdminOrderAlert', () => {
  const order = (over = {}) => ({ _id: 'order123', ...over });

  test.each(['customer', 'admin'])('a %s-initiated cancel alerts the support inbox', (cancelledBy) => {
    service._enqueueAdminOrderAlert(order({ cancelledBy }), 'cancelled');

    expect(mockNotificationsAdd).toHaveBeenCalledWith('send-admin-order-cancelled-alert', {
      orderId: 'order123',
    });
  });

  test.each(['system', undefined])(
    'a %s-initiated cancel does NOT alert support',
    (cancelledBy) => {
      service._enqueueAdminOrderAlert(order({ cancelledBy }), 'cancelled');
      expect(mockNotificationsAdd).not.toHaveBeenCalled();
    }
  );

  test.each(['shipped', 'delivered', 'processing', 'returned'])(
    'non-cancelled status %s does NOT alert support',
    (status) => {
      service._enqueueAdminOrderAlert(order({ cancelledBy: 'customer' }), status);
      expect(mockNotificationsAdd).not.toHaveBeenCalled();
    }
  );
});
