/**
 * A customer deletes their own account from the phone app.
 *
 * Apple's App Review rule 5.1.1(v) and Google Play both require that deleting
 * an account can be started AND done inside the app. Owner approval 2026-12-19.
 *
 * What it does:
 *   - Orders, payments, invoices and returns are FINANCIAL RECORDS: they are
 *     never deleted or edited. Each order keeps its own snapshot of what was
 *     charged and where it went (root CLAUDE.md: "orders are immutable"), and
 *     keeps pointing at the user row, which stays, anonymised.
 *   - The user row loses everything personal: name, email, phone numbers,
 *     saved addresses, business profile, avatar, Google/Apple links, password
 *     and every session (sessionVersion is bumped, so every token already
 *     issued stops working on the next request).
 *   - Personal side data goes: cart, wishlists, push devices, app inbox,
 *     saved locations, saved reels, pending back-in-stock requests. The
 *     customer's own reels are taken down.
 *
 * What it refuses (409, with a plain reason the app shows):
 *   - an order still on its way (processing or shipped): we still need to
 *     reach the customer to deliver it;
 *   - store credit (refund wallet) left on the account: that is money we owe,
 *     so it is settled with support first, never silently forfeited.
 *   Loyalty points (karma) are forfeited; the app says so before confirming.
 *
 * Staff, admins and company logins cannot delete themselves here: their access
 * is removed by HR / the admin, and their actions must stay attributable.
 *
 * No transaction (tests and some environments run a standalone MongoDB), so
 * the order is the safety: side data first, the user row LAST. If anything
 * fails half-way the account still exists, still signs in, and the customer
 * can simply try again; every step is safe to repeat.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import userRepository from '../../repositories/userRepository.js';
import { findOpenOrderIds, removePersonalSideData } from '../../repositories/accountDeletionRepository.js';

/** Fulfilment states where a parcel is still owed to the customer. */
export const OPEN_ORDER_STATUSES = Object.freeze(['processing', 'shipped']);
export const DELETED_NAME = 'Deleted customer';
/** Never routable: `.invalid` is reserved (RFC 2606). Unique per user, so the email index holds. */
export const deletedEmailFor = (userId) => `deleted-${String(userId)}@deleted.invalid`;

export class AccountDeletionError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'AccountDeletionError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Why this account cannot be deleted right now, or null. Read-only: the app asks before confirming. */
export async function deletionBlocker(user) {
  if (!user) return { status: 404, code: 'NOT_FOUND', message: 'Account not found.' };
  if (user.deletedAt) return { status: 410, code: 'ALREADY_DELETED', message: 'This account has already been deleted.' };
  if (user.role !== 'customer' || user.companyAccount || user.staff?.active) {
    return {
      status: 403,
      code: 'STAFF_ACCOUNT',
      message: 'Staff accounts are closed by HR or the admin, not from the app.',
    };
  }

  const open = await findOpenOrderIds(user._id, OPEN_ORDER_STATUSES);
  if (open.length) {
    return {
      status: 409,
      code: 'OPEN_ORDERS',
      message: 'You have an order on its way. You can delete your account once it is delivered.',
      extra: { orders: open },
    };
  }

  if ((user.wallet?.balance ?? 0) > 0) {
    return {
      status: 409,
      code: 'STORE_CREDIT',
      message: 'You still have store credit. Please contact us to use or settle it before deleting your account.',
      extra: { storeCredit: user.wallet.balance },
    };
  }
  return null;
}

/** What the app shows before the customer confirms. */
export async function deletionPreview(userId) {
  const user = await userRepository.findDeletionState(userId);
  const blocker = await deletionBlocker(user);
  return {
    canDelete: !blocker,
    blocker: blocker ? { code: blocker.code, message: blocker.message, ...(blocker.extra || {}) } : null,
    loyaltyPointsLost: user?.karmaPoints ?? 0,
  };
}

/**
 * Delete (anonymise) the account. Returns { deletedAt }. Throws AccountDeletionError.
 * `onBeforeCommit` runs after every check passes and before anything changes
 * (the route uses it to revoke the Apple grant).
 */
export async function deleteCustomerAccount(userId, { onBeforeCommit } = {}) {
  const user = await userRepository.findDeletionState(userId);
  const blocker = await deletionBlocker(user);
  if (blocker) throw new AccountDeletionError(blocker.status, blocker.code, blocker.message, blocker.extra);

  if (typeof onBeforeCommit === 'function') await onBeforeCommit(user);

  await removePersonalSideData(user._id);

  // A password nobody knows, so the bcrypt-required field stays valid and nothing can match it.
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  const deletedAt = new Date();
  // Guarded on `deletedAt` absent and the same checks, so a double tap deletes once.
  const done = await userRepository.anonymiseCustomer(user._id, {
    set: {
      name: DELETED_NAME,
      email: deletedEmailFor(user._id),
      passwordHash: unusable,
      isVerified: false,
      deletedAt,
      addresses: [],
      claimedOrders: [],
      refreshTokens: [],
      tokenInvalidBefore: deletedAt,
      mustResetPassword: false,
      isGuest: false,
    },
    unset: {
      phone: '',
      alternatePhone: '',
      appleSub: '',
      businessProfile: '',
      avatar: '',
      profile: '',
      verificationToken: '',
      verificationTokenExpire: '',
      resetPasswordToken: '',
      resetPasswordExpire: '',
      magicLinkToken: '',
      magicLinkExpires: '',
      lastLoginIp: '',
      lastAdminIPHash: '',
      lastAdminUAHash: '',
      wpId: '',
      username: '',
    },
  });
  if (!done) throw new AccountDeletionError(410, 'ALREADY_DELETED', 'This account has already been deleted.');
  return { deletedAt };
}
