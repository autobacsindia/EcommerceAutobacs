/**
 * The personal side data removed when a customer deletes their account
 * (services/account/accountDeletionService.js). Orders, payments, invoices and
 * returns are financial records and are deliberately NOT here.
 */
import Order from '../models/Order.js';
import Cart from '../models/Cart.js';
import Wishlist from '../models/Wishlist.js';
import AppPushDevice from '../models/AppPushDevice.js';
import PushSubscription from '../models/PushSubscription.js';
import AppInboxItem from '../models/AppInboxItem.js';
import UserLocation from '../models/UserLocation.js';
import ReelSave from '../models/ReelSave.js';
import Reel from '../models/Reel.js';
import StockNotificationRequest from '../models/StockNotificationRequest.js';
import { REEL_STATUS } from '../config/reels.js';

/** Up to `limit` order ids of this customer in the given fulfilment states. Read-only. */
export async function findOpenOrderIds(userId, statuses, limit = 5) {
  const rows = await Order.find({ user: userId, status: { $in: statuses } }).select('_id').limit(limit).lean();
  return rows.map((o) => String(o._id));
}

/** Remove the customer's personal side data. Every step is safe to repeat. */
export async function removePersonalSideData(userId) {
  await Promise.all([
    Cart.deleteMany({ user: userId }),
    Wishlist.deleteMany({ user: userId }),
    AppPushDevice.deleteMany({ user: userId }),
    PushSubscription.deleteMany({ user: userId }),
    AppInboxItem.deleteMany({ user: userId }),
    UserLocation.deleteMany({ user: userId }),
    ReelSave.deleteMany({ user: userId }),
    StockNotificationRequest.deleteMany({ user: userId, status: 'pending' }),
    // Their own reels come down (not deleted: likes/reports still point at them).
    Reel.updateMany(
      { creator: userId, status: { $ne: REEL_STATUS.REMOVED } },
      { $set: { status: REEL_STATUS.REMOVED, rejectReason: 'Account deleted by the customer' } },
    ),
  ]);
}
