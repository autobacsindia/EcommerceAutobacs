import mongoose from 'mongoose';

/**
 * One piece of sales work, by one GTM member, on one India day (owner 2026-12-17:
 * "messages sent, calls made, follow-ups completed per person, by day and by date
 * range; a daily target of 50 follow-ups"). Append-only: never edited, never deleted.
 *
 *   follow_up  a completed follow-up: once per CUSTOMER per person per day
 *              (services/salesActivityService.js says what counts)
 *   message    a WhatsApp message sent from the panel (every one)
 *   call       a tap on a Call button in the panel (one per customer per 10 minutes)
 *   take       a lead taken (website/WhatsApp lead or Meta lead): once per LEAD per
 *              person per day, so take → release → take again counts once (owner
 *              2026-12-18: "each salesperson takes 50 new leads a day"). `customer`
 *              is `lead:<id>` / `meta_lead:<id>` here: it counts leads, not people.
 *
 * _id is the whole key and the only index, like models/GtmReplyDay.js:
 *   `${YYYY-MM-DD}|${userId}|${f|m|c}|${customer}[|…]`
 * so (a) a repeat — a double click, a retried request, a second outcome on the same
 * customer the same day — collides on _id and is counted once, with no read first;
 * (b) a day or a date range is an _id range on the primary index; one person's day is
 * a prefix range. No secondary index is needed, so nothing has to be built in prod.
 *
 * `customer` is the last 10 digits of the phone (the same person as a lead, a Meta
 * lead and a WhatsApp chat), or `lead:<id>` when there is no phone.
 */
export const ACTIVITY_KINDS = Object.freeze({ follow_up: 'f', message: 'm', call: 'c', take: 't' });
export const ACTIVITY_SOURCES = Object.freeze(['lead', 'meta_lead', 'whatsapp']);

const SalesActivitySchema = new mongoose.Schema(
  {
    _id: { type: String },
    day: { type: String, required: true }, // YYYY-MM-DD, India
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, default: '' },
    kind: { type: String, enum: Object.keys(ACTIVITY_KINDS), required: true },
    source: { type: String, enum: ACTIVITY_SOURCES, required: true },
    subjectId: { type: String, default: '' }, // the lead / Meta lead id, or the chat's phone
    customer: { type: String, required: true },
    outcome: { type: String, default: '' }, // follow_up: how it went (FOLLOW_UP_STATUSES)
    at: { type: Date, required: true },
  },
  { versionKey: false, collection: 'salesactivities' },
);

export default mongoose.models.SalesActivity || mongoose.model('SalesActivity', SalesActivitySchema);
