import { describeOpenFailure, isPaymentOpenFailure, toPaymentOpenFailure, PAYMENT_OPEN_FRIENDLY_MESSAGE } from './paymentOpenFailure';

const withStatus = (status: number | undefined, message: string) => Object.assign(new Error(message), { status });

describe('describeOpenFailure', () => {
  it.each([500, 502, 503, undefined])('hides raw gateway text on %p and allows a retry', (status) => {
    expect(describeOpenFailure(withStatus(status, 'Failed to create Razorpay order: Authentication failed')))
      .toEqual({ message: PAYMENT_OPEN_FRIENDLY_MESSAGE, retryable: true });
  });

  it.each([404, 409])('keeps the server reason on %p and blocks a retry', (status) => {
    expect(describeOpenFailure(withStatus(status, 'This order was cancelled, so it cannot be paid.')))
      .toEqual({ message: 'This order was cancelled, so it cannot be paid.', retryable: false });
  });

  it.each([408, 429])('treats %p as "try again later"', (status) => {
    expect(describeOpenFailure(withStatus(status, 'Too many requests')).retryable).toBe(true);
  });

  it('keeps the offline and ad-blocker hints, which already say what to do', () => {
    expect(describeOpenFailure(new Error('No internet connection. Please check your network and try again.')).message)
      .toMatch(/No internet/);
    expect(describeOpenFailure(new Error('Payment gateway failed to load. Please check your connection or disable ad blockers.')).message)
      .toMatch(/ad blockers/);
  });

  it('copes with a non-Error throw', () => {
    expect(describeOpenFailure(undefined)).toEqual({ message: PAYMENT_OPEN_FRIENDLY_MESSAGE, retryable: true });
  });
});

it('toPaymentOpenFailure tags the order and isPaymentOpenFailure recognises it', () => {
  const f = toPaymentOpenFailure(withStatus(500, 'x'), 'ord_9');
  expect(f).toMatchObject({ code: 'PAYMENT_NOT_OPENED', orderId: 'ord_9', retryable: true });
  expect(isPaymentOpenFailure(f)).toBe(true);
  expect(isPaymentOpenFailure(new Error('Payment cancelled'))).toBe(false);
  expect(isPaymentOpenFailure(null)).toBe(false);
});
