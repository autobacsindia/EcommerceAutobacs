/**
 * Net-LTV reversal for a completed RETURN refund (partial-refund variant of
 * ADR-006 / PAY-2).
 *
 * A return refund is usually PARTIAL and leaves the order `delivered`, so the
 * order-status-driven reversePurchase() (which reverses the whole order + the
 * paid-order count on a `returned`/`cancelled` transition) does not fit. Here we
 * subtract ONLY the refunded amount from the customer's totalSpentPaise and leave
 * the order count intact — the order still counts as a purchase.
 *
 * Fired from BOTH the immediate-completion path (returnController, when Razorpay
 * returns `processed`) and the refund.processed webhook (razorpayService). The
 * atomic claimLtvReversal() guard makes it fire exactly once across both.
 *
 * Best-effort: never throws into the refund/webhook path — a failed LTV adjustment
 * must not fail a refund that already left the gateway. It is logged for repair.
 *
 * ⚠️ ANY FURTHER EXACTLY-ONCE SIDE EFFECT OF THIS REFUND GOES *BEHIND* THIS CLAIM,
 * NOT BESIDE IT. The claim and the work it describes must move together; a second
 * effect behind a second claim creates a split brain where a row can be flagged as
 * handled by one guard while the other never ran. That is why the affiliate commission
 * clawback below lives inside this function rather than being called alongside it.
 */

import returnRequestRepository from '../repositories/returnRequestRepository.js';
import userRepository from '../repositories/userRepository.js';
import affiliateCommissionService from './affiliateCommissionService.js';
import orderRepository from '../repositories/orderRepository.js';
import { getOrderQueue } from '../queue/queues.js';
import { IN_FLIGHT_RETURN_STATUSES } from '../config/returnPolicy.js';

/** The same clean-up an admin-set `returned` runs (orderStatusService LOYALTY_JOB_BY_STATUS). */
export const FULL_RETURN_JOB = 'post-order-refunded';

/**
 * When this refund settles the LAST return of an order that came back whole, run the
 * order-level clean-up: give back redeemed points, release the coupon, take back the
 * points earned on the order, and close the affiliate commission.
 *
 * ── WHY HERE, NOT AT APPROVAL ─────────────────────────────────────────────────────
 * The order flips to `returned` when the last return is APPROVED
 * (orderRepository.markReturnedOnReturnApproval), and that flip is undone if the goods
 * fail inspection. Taking points back at approval would take them from a customer who
 * ends up keeping the goods. A settled refund is the point of no return.
 *
 * ── IDEMPOTENT ────────────────────────────────────────────────────────────────────
 * Fixed jobId per order, and every step of the job is itself once-only (ledger
 * checks, coupon release by order, clamped clawback), so a second return settling, a
 * webhook retry, or an admin also picking "Returned" cannot double anything.
 */
async function enqueueFullReturnCleanupIfDone(orderId, returnId) {
  const order = await orderRepository.findById(orderId);
  if (order?.status !== 'returned') return false;
  // Another return still waiting for its refund: that one's settlement runs this.
  if (await returnRequestRepository.hasInFlightForOrder(orderId, IN_FLIGHT_RETURN_STATUSES, returnId)) return false;
  if (!process.env.REDIS_URL) {
    console.warn(`[ReturnLTV] order ${orderId} fully returned but no queue — loyalty clean-up NOT run; repair by hand`);
    return false;
  }
  await getOrderQueue().add(FULL_RETURN_JOB, { orderId: String(orderId) }, { jobId: `${FULL_RETURN_JOB}|${orderId}` });
  return true;
}

/**
 * Reverse the net LTV for a completed return refund, exactly once.
 *
 * @param {string} returnId
 * @returns {Promise<{status, affiliateClawbackPaise, ltvDecrementedPaise}>} the amounts
 *   that ACTUALLY applied. The claim flag `refund.ltvReversed` cannot stand in for them:
 *   it is set before the work (exactly-once guard, not a success record) and this
 *   function swallows its own failures by design, so it stays `true` when nothing moved.
 *   A revert that trusted it would credit back spend that was never taken.
 */
export const reverseReturnLtvOnce = async (returnId) => {
  try {
    // Atomic claim: only the first caller flips refund.ltvReversed and proceeds.
    const rr = await returnRequestRepository.claimLtvReversal(returnId);
    // already reversed (or return not found)
    if (!rr) return { status: 'skipped', affiliateClawbackPaise: 0, ltvDecrementedPaise: 0 };

    const amountPaise = Math.round((rr.refund?.finalAmount || 0) * 100);

    /*
      ⚠️ THE AFFILIATE CLAWBACK RUNS FIRST, AND IS NOT GATED ON `rr.user`.

      It used to sit after an `if (!rr.user || amountPaise <= 0) return` early exit — and
      that exit happens AFTER `claimLtvReversal` has already burned the one-shot claim.
      So a return on an order with no registered user (an offline/admin return, a legacy
      import) skipped the clawback PERMANENTLY: the claim was spent, nothing would ever
      call it again, and the affiliate stayed paid in full for goods that came back.

      The two effects have different preconditions and must not share a guard:
        - the LTV decrement needs a USER to decrement, and a non-zero amount;
        - the clawback needs only an ORDER, because the commission is attached to the
          order, not to the buyer's account.

      Running it first also means the money-RECOVERY effect is the one that survives if
      anything below throws.

      Best-effort within the claim: a ledger failure must not fail a refund that has
      already left the gateway. It is logged loudly for repair.
    */
    let takenPaise = 0;
    if (rr.order) {
      try {
        const clawback = await affiliateCommissionService.clawbackForLines(
          rr.order, rr.items, 'return_refunded',
        );
        /*
          Persist what the clawback ACTUALLY took, post-clamp. A revert of an offline
          refund reinstates exactly this figure rather than re-deriving it from an order
          that may have changed since — any drift between the two would land in an
          affiliate's ledger as money that was never owed or never returned.

          Best-effort inside the best-effort: failing to record the figure must not fail
          the clawback that already happened. A missing figure makes a later revert skip
          the reinstate, which leaves the affiliate under-paid and visible, rather than
          over-paid and silent.
        */
        takenPaise = Math.max(0, Number(clawback?.amountPaise) || 0);
        if (takenPaise > 0) {
          await returnRequestRepository.setAppliedAmounts(returnId, { affiliateClawbackPaise: takenPaise })
            .catch((err) => console.error(
              `[ReturnLTV] could not record clawback figure for return ${returnId}: ${err.message}`,
            ));
        }
      } catch (err) {
        const message = `[Affiliate] Commission clawback FAILED for return ${returnId} on order `
          + `${rr.order}. The refund is committed; the affiliate ledger overstates what is `
          + 'owed by that line\'s share and needs manual repair.';
        console.error(message, err.message);
      }
    }

    // Behind the same claim (see the note at the top), and before the user/amount
    // exit below, which has nothing to do with the order-level clean-up.
    if (rr.order) {
      try {
        await enqueueFullReturnCleanupIfDone(rr.order, rr._id);
      } catch (err) {
        console.error(`[ReturnLTV] full-return clean-up NOT queued for order ${rr.order} `
          + `(return ${returnId}): ${err.message}. Points/coupon need manual repair.`);
      }
    }

    if (!rr.user || amountPaise <= 0) {
      return { status: 'noop', affiliateClawbackPaise: takenPaise, ltvDecrementedPaise: 0 };
    }

    await userRepository.decrementSpend(rr.user, { amountPaise });
    // Only after the decrement succeeded — this is the figure a revert credits back.
    await returnRequestRepository.setAppliedAmounts(returnId, { ltvDecrementedPaise: amountPaise })
      .catch((err) => console.error(
        `[ReturnLTV] could not record LTV figure for return ${returnId}: ${err.message}`,
      ));

    console.log(`[ReturnLTV] reversed ₹${rr.refund.finalAmount} for return ${returnId} (user ${rr.user})`);
    return { status: 'reversed', affiliateClawbackPaise: takenPaise, ltvDecrementedPaise: amountPaise };
  } catch (err) {
    /*
      Swallowed on purpose — a failed LTV adjustment must not fail a refund that has
      already left the gateway. But it is reported as ZERO applied, so a later revert
      reverses nothing rather than crediting back spend that was never taken.
    */
    console.error(`[ReturnLTV] reversal failed for return ${returnId}:`, err.message);
    return { status: 'error', affiliateClawbackPaise: 0, ltvDecrementedPaise: 0 };
  }
};

export default { reverseReturnLtvOnce };
