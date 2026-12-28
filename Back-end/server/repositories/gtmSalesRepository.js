/**
 * What the GTM team has sold: paid orders credited to a salesperson, counted on the day
 * the payment was confirmed (`listDate` = paidAt once paid), the same day Roav Points use.
 * Every read rides staff_sales_by_payment_list_date (partial on salesUser, so `$type`
 * restates its filter; without it the planner scans the collection).
 */
import Order from '../models/Order.js';

const PAID = Object.freeze({ salesUser: { $type: 'objectId' }, paymentStatus: 'paid' });

const gtmSalesRepository = {
  /** Per salesperson in [from, to): [{ _id: user, orders, value }] — value in rupees. */
  soldBetween: (from, to) => Order.aggregate([
    { $match: { ...PAID, listDate: { $gte: from, $lt: to } } },
    { $group: { _id: '$salesUser', orders: { $sum: 1 }, value: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
  ]),
};

export default gtmSalesRepository;
