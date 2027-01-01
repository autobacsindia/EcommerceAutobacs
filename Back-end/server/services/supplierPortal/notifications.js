/**
 * The Autobacs Partner in-app notification feed — DERIVED, not stored.
 *
 * Every event a supplier needs to hear about is already recorded on its own
 * record, with a timestamp, by the code that made it happen:
 *
 *   account reviewed     SupplierAccount.reviewedAt + status
 *   product reviewed     SupplierListing.reviewedAt + status (live / changes_requested / rejected)
 *   new enquiry          SupplierEnquiry.createdAt (sent to their linked Supplier)
 *   payment sent         PaymentRequest.payment.transactionAt|paidAt (status paid)
 *   price change checked SupplierPriceReview.decidedAt (applied / kept) — never our price
 *   Carkart quote ready  SalesQuotation.partner.sharedAt (buyers; services/partnerQuotationService.js)
 *   stock running low    SupplierListing.stockAlertAt (set when a stock move crosses
 *                        into low / out; shown only while it is still low / out)
 *
 * So the feed reads those (last FEED_DAYS days, each bounded and indexed) and
 * merges them newest first. Nothing new to write on every procurement action,
 * nothing that can drift from the truth, no retries to make idempotent. "Read"
 * is one timestamp on the account (`notificationsSeenAt`), only ever moved forward.
 *
 * No push yet: a phone notification needs Expo push tokens + an EAS project
 * (a separate, owner-approved step). The app shows a badge from `unread`.
 */
import accounts from '../../repositories/supplierAccountRepository.js';
import listingsRepo from '../../repositories/supplierListingRepository.js';
import enquiriesRepo from '../../repositories/supplierEnquiryRepository.js';
import paymentRequestRepository from '../../repositories/paymentRequestRepository.js';
import priceReviewRepo from '../../repositories/supplierPriceReviewRepository.js';
import { stockOf } from '../../utils/supplierPortalView.js';
import { sharedSince as quotesSharedSince } from '../partnerQuotationService.js';
import { hasPartnerRole } from '../../utils/partnerRoles.js';
import { notFound } from './errors.js';

export const FEED_DAYS = 30;
export const FEED_MAX = 50;
const PER_SOURCE = 50;
const DAY = 24 * 60 * 60 * 1000;
const iso = (d) => new Date(d).toISOString();
const paiseOf = (rupees) => Math.round((Number(rupees) || 0) * 100);
const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const ACCOUNT_TEXT = {
  approved: { title: 'You are approved', body: 'Your account is approved. You can add products now.' },
  changes_requested: { title: 'Please update your details', body: 'Procurement asked for a change to your sign-up details.' },
  rejected: { title: 'Sign-up not approved', body: 'Procurement could not approve your account.' },
  suspended: { title: 'Account paused', body: 'Your account is paused. Contact us for help.' },
};
const LISTING_TEXT = {
  live: (t) => ({ title: 'Product is live', body: `${t} is approved and on sale.` }),
  changes_requested: (t) => ({ title: 'Product needs a fix', body: `${t}: procurement asked for a change.` }),
  rejected: (t) => ({ title: 'Product not approved', body: `${t} was not approved.` }),
};

function accountEvents(a, since) {
  if (!a.reviewedAt || a.reviewedAt < since || !ACCOUNT_TEXT[a.status]) return [];
  return [{ id: `account:${a.status}:${a.reviewedAt.getTime()}`, kind: 'account', at: iso(a.reviewedAt), ...ACCOUNT_TEXT[a.status], note: a.reviewNote || '', target: { type: 'profile' } }];
}

function listingEvents(rows, since) {
  return rows
    .filter((l) => l.reviewedAt && l.reviewedAt >= since && LISTING_TEXT[l.status])
    .map((l) => ({
      id: `listing:${l._id}:${l.reviewedAt.getTime()}`,
      kind: 'listing',
      at: iso(l.reviewedAt),
      ...LISTING_TEXT[l.status](l.title),
      note: l.status === 'live' ? '' : (l.reviewNote || ''),
      target: { type: 'listing', id: String(l._id) },
    }));
}

/** What is left to do on it: an answered or closed enquiry must not ask for a price again. */
function enquiryNext(e, sid) {
  if (e.status === 'closed') return 'closed.';
  const mine = (e.suppliers || []).find((s) => String(s.supplier) === String(sid));
  return mine?.repliedAt ? 'you replied.' : 'reply with your price.';
}

function enquiryEvents(rows, sid) {
  return rows.map((e) => ({
    id: `enquiry:${e._id}`,
    kind: 'enquiry',
    at: iso(e.createdAt),
    title: 'New enquiry',
    body: `${e.ref}: ${(e.items || []).length} item${(e.items || []).length === 1 ? '' : 's'} — ${enquiryNext(e, sid)}`,
    note: '',
    target: { type: 'enquiry', id: String(e._id) },
  }));
}

function paymentEvents(rows, since) {
  return rows
    .map((r) => ({ r, at: r.payment?.transactionAt || r.payment?.paidAt }))
    .filter(({ at }) => at && at >= since)
    .map(({ r, at }) => {
      const currency = r.currency || 'INR';
      const paise = currency === 'INR' ? paiseOf(r.amount) : paiseOf(r.foreignAmount);
      const amount = currency === 'INR' ? rupees(paise) : `${currency} ${(paise / 100).toLocaleString('en-IN')}`;
      return {
        id: `payment:${r._id}`,
        kind: 'payment',
        at: iso(at),
        title: 'Payment sent',
        body: r.payment?.method === 'credit' ? `${r.number} was settled from your credit.` : `${amount} sent (${r.number}).`,
        note: '',
        target: { type: 'payments' },
      };
    });
}

function priceReviewEvents(rows) {
  return rows.filter((r) => r.decidedAt).map((r) => ({
    id: `price:${r._id}`,
    kind: 'listing',
    at: iso(r.decidedAt),
    title: 'Price change checked',
    // The supplier's own new cost only — never our selling price or what we decided.
    body: `${r.listing?.title || 'Your product'}: your new cost ${rupees(r.newCostPaise)} + GST is checked.`,
    note: '',
    target: r.listing?._id ? { type: 'listing', id: String(r.listing._id) } : { type: 'products' },
  }));
}

function stockEvents(rows) {
  return rows
    .map((l) => ({ l, now: stockOf(l) }))
    // Only while it is still low / out (received since → the alert is old news).
    .filter(({ l, now }) => l.status !== 'withdrawn' && (now.state === 'low' || now.state === 'out'))
    .map(({ l, now }) => ({
      id: `stock:${l._id}:${l.stockAlertAt.getTime()}`,
      kind: 'stock',
      at: iso(l.stockAlertAt),
      title: now.state === 'out' ? 'Out of stock' : 'Running low',
      body: now.state === 'out' ? `${l.title}: none left in your stock.` : `${l.title}: ${now.qty} left (you asked to be told at ${now.lowAt}).`,
      note: '',
      target: { type: 'listing', id: String(l._id) },
    }));
}

/** A quote sales shared with this buyer. While a newer version is being made it is not "ready". */
function quoteEvents(rows) {
  return rows.filter((q) => q.status === 'open' && q.partner.sharedVersion === q.version).map((q) => ({
    id: `quote:${q._id}:${q.version}`,
    // `enquiry`, not a new kind: apps already installed can only draw the kinds they know.
    kind: 'enquiry',
    at: iso(q.partner.sharedAt),
    title: 'Your quote is ready',
    body: `${q.number}: ${rupees(paiseOf(q.totalAmount))}. Open it to accept.`,
    note: '',
    target: { type: 'quote', id: String(q._id) },
  }));
}

/** The feed, newest first, plus how many are newer than the last "seen". */
export async function feed(supplierRef, now = new Date()) {
  const account = await accounts.findNotificationState(supplierRef._id);
  if (!account) throw notFound();
  const since = new Date(now.getTime() - FEED_DAYS * DAY);
  const sid = account.supplierId;
  const [listingRows, enquiryRows, paymentRows, priceRows, stockRows, quoteRows] = await Promise.all([
    listingsRepo.reviewedSince(account._id, since, PER_SOURCE),
    sid ? enquiriesRepo.sentSince(sid, since, PER_SOURCE) : [],
    // A payment raised before the window can be paid inside it: look back further on createdAt.
    sid ? paymentRequestRepository.paidForSupplierSince(sid, new Date(since.getTime() - 60 * DAY), PER_SOURCE) : [],
    priceReviewRepo.decidedForSupplierSince(account._id, since, PER_SOURCE),
    listingsRepo.stockAlertsSince(account._id, since, PER_SOURCE),
    hasPartnerRole(account, 'buyer') ? quotesSharedSince(account._id, since, PER_SOURCE) : [],
  ]);
  const items = [
    ...accountEvents(account, since),
    ...listingEvents(listingRows, since),
    ...enquiryEvents(enquiryRows, sid),
    ...paymentEvents(paymentRows, since),
    ...priceReviewEvents(priceRows),
    ...stockEvents(stockRows),
    ...quoteEvents(quoteRows),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id.localeCompare(b.id))).slice(0, FEED_MAX);
  const seenAt = account.notificationsSeenAt || null;
  return {
    notifications: items,
    unread: items.filter((i) => !seenAt || new Date(i.at) > seenAt).length,
    seenAt: seenAt ? iso(seenAt) : null,
  };
}

/** "I have looked": moves `notificationsSeenAt` forward to now (never back). Idempotent. */
export async function markSeen(supplierRef, now = new Date()) {
  await accounts.markNotificationsSeen(supplierRef._id, now);
  return { seenAt: iso(now) };
}
