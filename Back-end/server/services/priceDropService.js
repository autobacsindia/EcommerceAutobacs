/**
 * "A saved item got cheaper": one app notification per customer.
 *
 *   price changed (models/plugins/priceChangeWatch.js)
 *     → check-price-drop, 15 minutes later: is it still cheaper, and can it be bought?
 *     → send-price-drop-push, one per customer who saved it
 *
 * Every price is read from the database at send time; the job only carries what the
 * price was before. Reuses the back-in-stock parts: the in-app list, then sendOnce
 * (claim first, so a retry or a second worker never sends twice).
 *
 * Limits: one entry per product, price and day in the in-app list, and at most one
 * phone notification per customer per day, so a store-wide sale cannot flood anyone.
 * A customer who turned alerts off has no registered phone and gets no notification.
 *
 * Off by default: feature switch `price-drop-alerts` (customer app). It is checked at
 * both steps, so turning it off also stops what is already queued.
 */
import productRepository from '../repositories/productRepository.js';
import userRepository from '../repositories/userRepository.js';
import wishlistRepository from '../repositories/wishlistRepository.js';
import * as queues from '../queue/queues.js';
import { biggestDrop } from '../utils/priceDropDetect.js';
import { isFeatureOn } from './featureFlagService.js';
import { sendOnce } from './appPush/appPushService.js';
import { saveToInbox } from './appPush/appInboxService.js';

export const PRICE_DROP_PUSH_JOB = 'send-price-drop-push';
const PAGE = 500;

const switchedOn = () => isFeatureOn('customer-app', 'price-drop-alerts');
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/** The day in India, so "once a day" turns over at midnight there. */
const istDay = (now) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/**
 * @param {string} productId
 * @param {Record<string, number>} before prices before the change (utils/priceDropDetect.js)
 */
export async function checkPriceDrop(productId, before, now = new Date()) {
  if (!(await switchedOn())) return { status: 'off' };
  const product = await productRepository.findPriceView(productId);
  if (!product?.slug || product.isActive === false) return { status: 'no-product' };
  const drop = biggestDrop(before, product, now);
  if (!drop) return { status: 'no-drop' };

  const day = istDay(now);
  const queue = queues.getNotificationsQueue();
  const seen = new Set(); // one person may have saved it in several lists
  let after = null;
  for (;;) {
    const lists = await wishlistRepository
      .find({ 'items.product': product._id, ...(after ? { _id: { $gt: after } } : {}) })
      .select('user').sort({ _id: 1 }).limit(PAGE).lean();
    for (const { user } of lists) {
      const userId = String(user);
      if (seen.has(userId)) continue;
      seen.add(userId);
      await queue.add(
        PRICE_DROP_PUSH_JOB,
        { userId, productId: String(product._id), was: drop.was, targetId: drop.targetId, day },
        { jobId: `app-push|price-drop|${product._id}|${userId}|${drop.now}|${day}` },
      );
    }
    if (lists.length < PAGE) break;
    after = lists[lists.length - 1]._id;
  }
  return { status: 'ok', customers: seen.size };
}

/** One customer. Throws only on a temporary Expo failure, so the retry sends once. */
export async function sendPriceDropPush({ userId, productId, was, targetId, day }, deps = {}, now = new Date()) {
  if (!(await switchedOn())) return { status: 'off' };
  const [product, user, saved] = await Promise.all([
    productRepository.findPriceView(productId),
    userRepository.findNotDeletedId(userId),
    wishlistRepository.findOne({ user: userId, 'items.product': productId }).select('_id').lean(),
  ]);
  if (!user) return { status: 'no-user' };
  if (!saved) return { status: 'no-longer-saved' };
  if (!product?.slug || product.isActive === false) return { status: 'no-product' };
  // The price may have moved again since the check: only say what is true now.
  const drop = biggestDrop({ [targetId]: was }, product, now);
  if (!drop) return { status: 'no-drop' };

  const name = `${product.name}${drop.label ? ` (${drop.label})` : ''}`.slice(0, 160);
  const message = {
    title: 'Price drop on a saved item',
    body: `${name} is now ${rupees(drop.now)}, down from ${rupees(drop.was)}.`,
    data: { type: 'product', slug: product.slug, url: `/product/${product.slug}` },
  };
  await saveToInbox(`price-drop:${product._id}:${userId}:${drop.now}:${day}`, userId, message);
  return sendOnce(`price-drop-day:${userId}:${day}`, userId, message, deps);
}

export default { checkPriceDrop, sendPriceDropPush };
