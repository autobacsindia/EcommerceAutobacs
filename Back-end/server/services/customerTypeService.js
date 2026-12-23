/**
 * Business (B2B) vs personal (B2C) customer ACCOUNTS — owner, 2026-11-30.
 *
 * One concept, reused: the type is the same `individual | enterprise` pair that
 * Order.buyer.type and the GTM B2B/B2C check already use (config/buyer.js,
 * utils/salesType.js). It lives on the user as `buyerType`; ABSENT = personal.
 *
 * Owner's rules (2026-11-30):
 *   - Self-declared "business" is trusted at once (the GSTIN must still pass its
 *     check digit). Being business only REMOVES offers, so nobody gains by lying.
 *   - A customer may move personal → business themself. Business → personal only
 *     through accounts / the admin — otherwise a business flips to personal, uses
 *     a coupon, and flips back.
 *   - A business account gets no website offers (coupons, festival offer, karma,
 *     ₹0-delivery offer); catalogue sale prices still apply. See pricingService.
 *
 * Every change is recorded on the user (`buyerTypeChanges`, newest 50) AND in
 * AuditLog: who, when, old → new, why.
 */
import mongoose from 'mongoose';
import customerAccountRepository from '../repositories/customerAccountRepository.js';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import { validateGstin } from '../utils/gstin.js';
import { BUYER_TYPES, BUYER_TYPE_VALUES } from '../config/buyer.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { escapeRegex, phoneSearchPattern } from '../utils/identity.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const trimmed = (v) => String(v ?? '').trim();

export const CHANGE_SOURCES = Object.freeze({ SIGNUP: 'signup', CUSTOMER: 'customer', ACCOUNTS: 'accounts' });
export const CHANGES_KEPT = 50;
export const REASON_MIN = 3;
export const REASON_MAX = 300;
export const NAME_MAX = 200;
export const PAGE_SIZE = 25;
export const PAGE_SIZE_MAX = 50;
export const SEARCH_MAX = 100;

/** What a customer sees when they try an offer on a business account. */
export const B2B_NO_OFFERS_MESSAGE =
  'Offers and coupons are for personal customers. Business accounts pay the regular website price.';
export const B2B_OFFER_ERROR_CODE = 'b2b_no_offers';

/** The account's type. Absent / anything unexpected → individual (personal). */
export const accountTypeOf = (user) =>
  user?.buyerType === BUYER_TYPES.ENTERPRISE ? BUYER_TYPES.ENTERPRISE : BUYER_TYPES.INDIVIDUAL;

export const isBusinessAccount = (user) => accountTypeOf(user) === BUYER_TYPES.ENTERPRISE;

/**
 * Read the account type FROM THE DATABASE. Pricing calls this on every quote and
 * order, so a type changed a second ago (accounts switching a customer) is what
 * the next quote charges. Projected + lean: one indexed _id read.
 */
export async function loadAccountType(userId, session = null) {
  if (!userId || !mongoose.isValidObjectId(String(userId))) return BUYER_TYPES.INDIVIDUAL;
  return accountTypeOf(await customerAccountRepository.findType(userId, session));
}

/** May this user manage customer types? Accounts team (active staff) and the admin. */
export const mayManageCustomers = (u) =>
  u?.role === 'admin'
  || (u?.role === 'staff' && u.staff?.active === true && u.staff?.team === STAFF_TEAMS.ACCOUNTS);

/**
 * Validate the small set of company details a business account carries.
 * Billing address is optional (owner: "don't collect everything"); when given,
 * its state comes from the GSTIN, never from the client.
 */
export function resolveBusinessDetails(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const legalName = trimmed(input.legalName);
  if (!legalName) throw fail('Enter your company name (as registered for GST).');
  if (legalName.length > NAME_MAX) throw fail(`Company name must be ${NAME_MAX} characters or fewer.`);
  const tradeName = trimmed(input.tradeName);
  if (tradeName.length > NAME_MAX) throw fail(`Trade name must be ${NAME_MAX} characters or fewer.`);

  const gst = validateGstin(input.gstin);
  if (!gst.valid) {
    throw fail(gst.reason === 'missing' ? 'Enter your 15-character GSTIN.' : gst.message);
  }

  const details = { legalName, gstin: gst.gstin, stateCode: gst.stateCode };
  if (tradeName) details.tradeName = tradeName;

  const b = input.billingAddress && typeof input.billingAddress === 'object' ? input.billingAddress : null;
  if (b && [b.addressLine1, b.addressLine2, b.city, b.postalCode, b.phone].some((v) => trimmed(v))) {
    const missing = [['addressLine1', 'address'], ['city', 'city'], ['postalCode', 'PIN code']]
      .filter(([k]) => !trimmed(b[k])).map(([, label]) => label);
    if (missing.length) throw fail(`Billing address: please add the ${missing.join(', ')}, or leave it all empty.`);
    if (!/^[1-9][0-9]{5}$/.test(trimmed(b.postalCode))) throw fail('Billing PIN code must be 6 digits.');
    details.billingAddress = {
      addressLine1: trimmed(b.addressLine1),
      ...(trimmed(b.addressLine2) && { addressLine2: trimmed(b.addressLine2) }),
      city: trimmed(b.city),
      state: gst.state,
      stateCode: gst.stateCode,
      postalCode: trimmed(b.postalCode),
      country: 'India',
      ...(trimmed(b.phone) && { phone: trimmed(b.phone) }),
    };
  }
  return details;
}

/**
 * The sign-up answer. `accountType` is 'business' | 'personal' (the words the
 * form uses) or the stored values. Absent → null: an older client (the phone
 * app) that does not ask yet — the caller marks the account "ask later".
 * @returns {null | { buyerType: string, businessProfile?: object }}
 */
export function parseSignupType(body = {}) {
  const raw = trimmed(body.accountType).toLowerCase();
  if (!raw) return null;
  const type = raw === 'business' ? BUYER_TYPES.ENTERPRISE
    : raw === 'personal' ? BUYER_TYPES.INDIVIDUAL
      : raw;
  if (!BUYER_TYPE_VALUES.includes(type)) throw fail('Choose "Business" or "Personal".');
  if (type === BUYER_TYPES.INDIVIDUAL) return { buyerType: type };
  return { buyerType: type, businessProfile: { ...resolveBusinessDetails(body.business), updatedAt: new Date() } };
}

/** Fields of a type-change record that the sign-up path writes directly. */
export const signupChangeRecord = (buyerType, profile) => ({
  at: new Date(),
  source: CHANGE_SOURCES.SIGNUP,
  to: buyerType,
  ...(profile && { after: { legalName: profile.legalName, tradeName: profile.tradeName, gstin: profile.gstin } }),
});

const companyOf = (p) => (p ? { legalName: p.legalName, tradeName: p.tradeName, gstin: p.gstin } : undefined);

/** The client-safe shape of a user's account type (for /auth/me, profile, staff list). */
export function shapeAccountType(user) {
  const p = user?.businessProfile;
  return {
    accountType: accountTypeOf(user),
    accountTypePending: user?.buyerTypePending === true,
    business: p ? {
      legalName: p.legalName,
      tradeName: p.tradeName || null,
      gstin: p.gstin,
      stateCode: p.stateCode || null,
      billingAddress: p.billingAddress?.addressLine1 ? p.billingAddress : null,
    } : null,
  };
}

/**
 * Compare-and-set write. `fromType` is what the caller saw: the update only lands
 * if the stored type is still that, so two accounts staff switching the same
 * customer at once record one change, and the second gets a 409.
 */
async function writeChange(userId, fromType, $set, $unset, record) {
  const typeGuard = fromType === BUYER_TYPES.ENTERPRISE
    ? { buyerType: BUYER_TYPES.ENTERPRISE }
    : { buyerType: { $ne: BUYER_TYPES.ENTERPRISE } };
  const update = {
    $push: { buyerTypeChanges: { $each: [record], $slice: -CHANGES_KEPT } },
  };
  if (Object.keys($set).length) update.$set = $set;
  if ($unset && Object.keys($unset).length) update.$unset = $unset;
  return customerAccountRepository.applyChange({ _id: userId, ...typeGuard }, update);
}

/**
 * The company profile is saved whole, but the account forms have no billing address
 * (checkout saves it): a form that does not mention one keeps the saved one, or
 * fixing a GSTIN would erase it. Not across states: the address must be in the
 * GSTIN's state (resolveBusinessDetails).
 */
function keepBillingAddress(parsed, user, input) {
  const old = user.businessProfile;
  if (!parsed.businessProfile || input.business?.billingAddress !== undefined) return;
  if (old?.billingAddress?.addressLine1 && old.stateCode === parsed.businessProfile.stateCode) {
    parsed.businessProfile.billingAddress = old.billingAddress;
  }
}

const sameCompany = (a, b) => (a?.legalName ?? null) === (b?.legalName ?? null)
  && (a?.tradeName ?? null) === (b?.tradeName ?? null)
  && (a?.gstin ?? null) === (b?.gstin ?? null)
  && JSON.stringify(a?.billingAddress ?? null) === JSON.stringify(b?.billingAddress ?? null);

/**
 * The customer's own answer / change. Allowed:
 *   - answering the one-time question (Google/Facebook sign-up)
 *   - personal → business (with company details)
 *   - business: updating their own company details
 * Refused: business → personal (only accounts can do that).
 */
export async function setOwnAccountType(req, input = {}) {
  const userId = req.user?._id;
  const user = await customerAccountRepository.findForChange(userId);
  if (!user) throw fail('Account not found.', 404);
  const current = accountTypeOf(user);
  const parsed = parseSignupType(input);
  if (!parsed) throw fail('Choose "Business" or "Personal".');
  keepBillingAddress(parsed, user, input);
  const to = parsed.buyerType;

  if (current === BUYER_TYPES.ENTERPRISE && to === BUYER_TYPES.INDIVIDUAL) {
    throw fail('A business account can only be changed to personal by our accounts team. Please contact us.', 403);
  }

  const $set = { buyerType: to };
  if (parsed.businessProfile) $set.businessProfile = parsed.businessProfile;
  const record = {
    at: new Date(),
    by: userId,
    byName: req.user?.name,
    source: user.buyerTypePending ? CHANGE_SOURCES.SIGNUP : CHANGE_SOURCES.CUSTOMER,
    from: current,
    to,
    ...(parsed.businessProfile && !sameCompany(user.businessProfile, parsed.businessProfile) && {
      before: companyOf(user.businessProfile),
      after: companyOf(parsed.businessProfile),
    }),
  };

  // Nothing to change and nothing to answer → no write, no history row.
  if (current === to && !user.buyerTypePending && !record.after) {
    return { changed: false, ...shapeAccountType(user) };
  }

  const saved = await writeChange(userId, current, $set, { buyerTypePending: '' }, record);
  if (!saved) throw fail('Your account changed while you were editing. Please reload and try again.', 409);
  auditLogger.logAction(req, 'UPDATE', 'User', userId, {
    change: 'account_type', source: record.source, from: current, to,
    ...(record.after && { before: record.before, after: record.after }),
  });
  return { changed: true, ...shapeAccountType(saved) };
}

/**
 * Accounts / admin switch a customer B2B ↔ B2C and/or edit their company details.
 * @param {object} input { accountType, business?, reason, expectedType }
 */
export async function setCustomerTypeByStaff(req, customerId, input = {}) {
  if (!mayManageCustomers(req.user)) throw fail('Only the accounts team or an admin can change a customer’s type.', 403);
  if (!mongoose.isValidObjectId(String(customerId))) throw fail('Customer not found.', 404);

  const reason = trimmed(input.reason);
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw fail(`Please give a reason (${REASON_MIN}–${REASON_MAX} characters).`);
  }
  const parsed = parseSignupType(input);
  if (!parsed) throw fail('Choose "Business" or "Personal".');

  const user = await customerAccountRepository.findForChange(customerId);
  if (!user || user.role !== 'customer') throw fail('Customer not found.', 404);
  const current = accountTypeOf(user);

  // Stale screen: Fathima's row said "personal" but someone already switched it.
  const expected = trimmed(input.expectedType);
  if (expected && expected !== current) {
    throw fail('Someone changed this customer a moment ago. Reload to see the latest.', 409);
  }

  keepBillingAddress(parsed, user, input);
  const to = parsed.buyerType;
  const companyChanged = parsed.businessProfile && !sameCompany(user.businessProfile, parsed.businessProfile);
  if (current === to && !companyChanged) throw fail('Nothing to change.');

  // Switching to personal KEEPS the saved company details (a later switch back
  // does not need retyping); they are simply not used while the account is personal.
  const $set = { buyerType: to };
  if (parsed.businessProfile) $set.businessProfile = parsed.businessProfile;
  const record = {
    at: new Date(),
    by: req.user._id,
    byName: req.user.name,
    source: CHANGE_SOURCES.ACCOUNTS,
    from: current,
    to,
    reason,
    ...(companyChanged && { before: companyOf(user.businessProfile), after: companyOf(parsed.businessProfile) }),
  };
  const saved = await writeChange(customerId, current, $set, { buyerTypePending: '' }, record);
  if (!saved) throw fail('Someone changed this customer a moment ago. Reload to see the latest.', 409);
  auditLogger.logAction(req, 'UPDATE', 'User', customerId, {
    change: 'account_type', source: record.source, from: current, to, reason,
    ...(companyChanged && { before: record.before, after: record.after }),
  });
  return shapeCustomerRow(saved, { withHistory: true });
}

/** One row of the accounts screen. */
export function shapeCustomerRow(u, { withHistory = false } = {}) {
  return {
    id: String(u._id),
    name: u.name,
    email: u.email || null,
    phone: u.phone || null,
    isGuest: u.isGuest === true,
    createdAt: u.createdAt,
    ...shapeAccountType(u),
    // Ordered with a GSTIN at checkout but still a personal account: probably a
    // business Fathima has not moved over yet.
    likelyBusiness: !isBusinessAccount(u) && Boolean(u.businessProfile?.gstin),
    ...(withHistory && {
      changes: (u.buyerTypeChanges || []).slice().reverse().map((c) => ({
        at: c.at, byName: c.byName || null, source: c.source, from: c.from || null, to: c.to,
        reason: c.reason || null, before: c.before || null, after: c.after || null,
      })),
    }),
  };
}

export const CUSTOMER_FILTERS = Object.freeze({
  all: () => ({}),
  business: () => ({ buyerType: BUYER_TYPES.ENTERPRISE }),
  personal: () => ({ buyerType: { $ne: BUYER_TYPES.ENTERPRISE } }),
  likely_business: () => ({ buyerType: { $ne: BUYER_TYPES.ENTERPRISE }, 'businessProfile.gstin': { $type: 'string' } }),
});

/** Turn the search box into a Mongo filter. Escaped; bounded length. */
export function searchFilter(rawQ) {
  const q = trimmed(rawQ).slice(0, SEARCH_MAX);
  if (!q) return {};
  const upper = q.toUpperCase().replace(/\s+/g, '');
  if (/^[0-9]{2}[A-Z0-9]{13}$/.test(upper)) return { 'businessProfile.gstin': upper };
  if (q.includes('@')) return { email: { $regex: `^${escapeRegex(q.toLowerCase())}` } };
  const phone = phoneSearchPattern(q);
  if (phone) return { $or: [{ phone: { $regex: phone } }, { 'addresses.phone': { $regex: phone } }] };
  const safe = escapeRegex(q);
  return {
    $or: [
      { name: { $regex: safe, $options: 'i' } },
      { 'businessProfile.legalName': { $regex: safe, $options: 'i' } },
      { 'businessProfile.tradeName': { $regex: safe, $options: 'i' } },
    ],
  };
}

/**
 * The accounts screen list. Keyset on _id (newest first), bounded — no skip.
 * @returns {{ customers: object[], nextCursor: string|null }}
 */
export async function listCustomers(req, { q, filter = 'all', cursor, limit } = {}) {
  if (!mayManageCustomers(req.user)) throw fail('Only the accounts team or an admin can see this list.', 403);
  const pick = CUSTOMER_FILTERS[filter];
  if (!pick) throw fail('Unknown filter.');
  const size = Math.min(Math.max(parseInt(limit, 10) || PAGE_SIZE, 1), PAGE_SIZE_MAX);

  const query = { role: 'customer', ...pick(), ...searchFilter(q) };
  if (cursor) {
    if (!mongoose.isValidObjectId(String(cursor))) throw fail('Bad page link.');
    query._id = { $lt: new mongoose.Types.ObjectId(String(cursor)) };
  }
  const rows = await customerAccountRepository.listPage(query, size + 1);
  const page = rows.slice(0, size);
  return {
    customers: page.map((u) => shapeCustomerRow(u)),
    nextCursor: rows.length > size ? String(page[page.length - 1]._id) : null,
  };
}

/** One customer with their change history, for the edit panel. */
export async function getCustomer(req, customerId) {
  if (!mayManageCustomers(req.user)) throw fail('Only the accounts team or an admin can see this.', 403);
  if (!mongoose.isValidObjectId(String(customerId))) throw fail('Customer not found.', 404);
  const u = await customerAccountRepository.findCustomer(customerId);
  if (!u) throw fail('Customer not found.', 404);
  return shapeCustomerRow(u, { withHistory: true });
}

/**
 * The raw `buyer` input a BUSINESS ACCOUNT's website order is resolved from.
 * The account decides (owner 2026-11-30): a business account's order is a B2B
 * order even if the browser sent "individual". When the checkout sent an
 * enterprise buyer, that is used (the customer may correct details at checkout);
 * otherwise the saved profile — with the shipping address as the bill-to when no
 * billing address was saved (buyerService still derives the state from the GSTIN).
 * A personal account's input passes through untouched.
 */
export function buyerInputForAccount(rawBuyer, user, shippingAddress) {
  if (!isBusinessAccount(user)) return rawBuyer;
  if (rawBuyer && typeof rawBuyer === 'object' && rawBuyer.type === BUYER_TYPES.ENTERPRISE) return rawBuyer;
  const p = user.businessProfile;
  if (!p?.gstin || !p?.legalName) {
    throw fail('Your business account has no GST details yet. Please add your company name and GSTIN in your profile.');
  }
  const billingAddress = p.billingAddress?.addressLine1 ? p.billingAddress : {
    addressLine1: [shippingAddress?.houseNumber, shippingAddress?.addressLine1].filter(Boolean).join(', '),
    addressLine2: shippingAddress?.addressLine2,
    city: shippingAddress?.city,
    postalCode: shippingAddress?.postalCode,
    phone: shippingAddress?.phone,
  };
  return { type: BUYER_TYPES.ENTERPRISE, legalName: p.legalName, gstin: p.gstin, billingAddress };
}
