/**
 * A full return settles → the order-level loyalty clean-up is queued, once.
 *
 * The order flips to `returned` when its last return is APPROVED, and nothing on the
 * returns path ran the clean-up an admin-picked "Returned" runs (post-order-refunded:
 * give back redeemed points, release the coupon, take back earned points, close the
 * affiliate commission). It now runs when the last refund settles — never at approval,
 * because an approval is undone if the goods fail inspection.
 */
import { jest } from '@jest/globals';

let rr;
let order;
let inFlight;
const inFlightCalls = [];
jest.unstable_mockModule('../../../repositories/returnRequestRepository.js', () => ({
  default: {
    claimLtvReversal: async () => rr,
    hasInFlightForOrder: async (...args) => { inFlightCalls.push(args); return inFlight; },
    setAppliedAmounts: async () => {},
  },
}));
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({
  default: { findById: async () => order },
}));
jest.unstable_mockModule('../../../repositories/userRepository.js', () => ({
  default: { decrementSpend: async () => {} },
}));
jest.unstable_mockModule('../../../services/affiliateCommissionService.js', () => ({
  default: { clawbackForLines: async () => ({ amountPaise: 0 }) },
}));
const queued = [];
let queueFails = false;
jest.unstable_mockModule('../../../queue/queues.js', () => ({
  getOrderQueue: () => ({
    add: async (name, data, opts) => {
      if (queueFails) throw new Error('redis down');
      queued.push({ name, data, opts });
    },
  }),
}));

const { reverseReturnLtvOnce, FULL_RETURN_JOB } = await import('../../../services/returnRefundLtvService.js');

beforeEach(() => {
  process.env.REDIS_URL = 'redis://test-only';
  rr = { _id: 'r1', order: 'o1', user: 'u1', items: [], refund: { finalAmount: 500 } };
  order = { _id: 'o1', status: 'returned' };
  inFlight = false;
  queueFails = false;
  queued.length = 0;
  inFlightCalls.length = 0;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { delete process.env.REDIS_URL; jest.restoreAllMocks(); });

describe('full return → loyalty clean-up', () => {
  it('the last refund of a fully returned order queues the clean-up with a fixed job id', async () => {
    await reverseReturnLtvOnce('r1');
    expect(queued).toEqual([{ name: FULL_RETURN_JOB, data: { orderId: 'o1' }, opts: { jobId: `${FULL_RETURN_JOB}|o1` } }]);
    expect(FULL_RETURN_JOB).toBe('post-order-refunded'); // the job orderWorker already handles
  });

  it('the in-flight check excludes the return being settled', async () => {
    await reverseReturnLtvOnce('r1');
    expect(inFlightCalls[0][0]).toBe('o1');
    expect(inFlightCalls[0][2]).toBe('r1');
  });

  it('a partial return (order still delivered) queues nothing', async () => {
    order.status = 'delivered';
    await reverseReturnLtvOnce('r1');
    expect(queued).toHaveLength(0);
  });

  it('another return still waiting for its refund: nothing yet', async () => {
    inFlight = true;
    await reverseReturnLtvOnce('r1');
    expect(queued).toHaveLength(0);
  });

  it('a return already handled (claim spent) queues nothing', async () => {
    rr = null;
    await reverseReturnLtvOnce('r1');
    expect(queued).toHaveLength(0);
  });

  it('runs even with no registered customer or a ₹0 refund (order-level, not user-level)', async () => {
    rr.user = null;
    rr.refund.finalAmount = 0;
    await reverseReturnLtvOnce('r1');
    expect(queued).toHaveLength(1);
  });

  it('a queue failure never fails the refund path, and is logged', async () => {
    queueFails = true;
    const res = await reverseReturnLtvOnce('r1');
    expect(res.status).toBe('reversed');
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/full-return clean-up NOT queued/));
  });
});
