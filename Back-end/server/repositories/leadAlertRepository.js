/**
 * Reads and writes for new-lead phone alerts (models/LeadAlert.js, LeadAlertConfig.js).
 * Every query here rides the primary key: a point read, an $in of ids, or an _id range.
 */
import LeadAlert from '../models/LeadAlert.js';
import LeadAlertConfig from '../models/LeadAlertConfig.js';
import Lead from '../models/Lead.js';
import MetaLead from '../models/MetaLead.js';
import SalesRep from '../models/SalesRep.js';
import { OPEN_LEAD_STATUSES, isMetaLeadResolved } from '../config/leadConstants.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isDup = (e) => e?.code === 11000;

export const alertKey = (source, leadId, userId) => `a|${source}|${idOf(leadId)}|${idOf(userId)}`;
export const reminderKey = (source, leadId, userId) => `r|${source}|${idOf(leadId)}|${idOf(userId)}`;
export const unassignedKey = (source, leadId) => `u|${source}|${idOf(leadId)}`;
// Every reminder key starts 'r|'; '}' sorts right after '|', so this range is exactly them.
const REMINDER_RANGE = { $gte: 'r|', $lt: 'r}' };

/** Insert-only; the rows whose key was new. A duplicate key = already there, not an error. */
async function insertNew(rows) {
  if (!rows.length) return [];
  try {
    return await LeadAlert.insertMany(rows, { ordered: false });
  } catch (err) {
    const errors = err?.writeErrors ?? (err?.code != null ? [err] : null);
    if (errors && errors.every((e) => isDup(e.err ?? e))) {
      return err.insertedDocs ?? [];
    }
    throw err;
  }
}

const leadAlertRepository = {
  /** When alerts started: written by the first call, then fixed. */
  async since(now) {
    const doc = await LeadAlert.findOneAndUpdate(
      { _id: 'state' }, { $setOnInsert: { since: now } }, { upsert: true, new: true, lean: true },
    );
    return doc.since;
  },

  /**
   * Claim "alert `userId` about this lead" for each of `people` ({ user, why }).
   * → the people this call won (never alerted before). For each, their one
   * reminder is queued at `dueAt` (when given).
   */
  async claim({ source, leadId, people, at, dueAt }) {
    const rows = people.map((p) => ({ _id: alertKey(source, leadId, p.user), source, lead: leadId, user: p.user, why: p.why, at }));
    const won = await insertNew(rows);
    const winners = new Set(won.map((r) => String(r._id)));
    const fresh = people.filter((p) => winners.has(alertKey(source, leadId, p.user)));
    if (dueAt && fresh.length) {
      await insertNew(fresh.map((p) => ({
        _id: reminderKey(source, leadId, p.user), source, lead: leadId, user: p.user, why: p.why, dueAt, at,
      })));
    }
    return fresh;
  },

  /** Of `keys` (u| keys), the ones already written. One $in on the primary key. */
  async existing(keys) {
    if (!keys.length) return new Set();
    const docs = await LeadAlert.find({ _id: { $in: keys } }, { _id: 1 }).lean();
    return new Set(docs.map((d) => d._id));
  },

  /** Mark the "nobody has it" alert as done for these leads. → keys this call won. */
  async markUnassigned(rows, at) {
    const won = await insertNew(rows.map((r) => ({ _id: unassignedKey(r.source, r.leadId), source: r.source, lead: r.leadId, at })));
    return new Set(won.map((r) => String(r._id)));
  },

  /** Reminders whose time has come, oldest first. Reads only the pending ones (an _id range). */
  dueReminders: (now, limit) => LeadAlert.find({ _id: REMINDER_RANGE, dueAt: { $lte: now } })
    .sort({ dueAt: 1 }).limit(limit).lean(),

  /** Take a reminder for sending. Only one caller gets the document back. */
  takeReminder: (id) => LeadAlert.findOneAndDelete({ _id: id }).lean(),

  /** The person opened the lead: their reminder is not needed. */
  cancelReminder: (source, leadId, userId) => LeadAlert.deleteOne({ _id: reminderKey(source, leadId, userId) }),

  /**
   * Who has the lead now, is it still open, and what it is (for the reminder's words).
   * → { open, owner (user id or ''), name, product, tab, primarySource }
   */
  async leadState(source, leadId) {
    if (source === 'meta') {
      const doc = await MetaLead.findById(leadId, { followingUpBy: 1, removedFromSheetAt: 1, name: 1, product: 1, tab: 1, followUpStatus: 1, resolution: 1 }).lean();
      if (!doc) return { open: false, owner: '' };
      return { open: !doc.removedFromSheetAt && !isMetaLeadResolved(doc), owner: idOf(doc.followingUpBy), name: doc.name, product: doc.product, tab: doc.tab };
    }
    const doc = await Lead.findById(leadId, { assignedRep: 1, status: 1, name: 1, primarySource: 1 }).lean();
    if (!doc) return { open: false, owner: '' };
    const rep = doc.assignedRep ? await SalesRep.findById(doc.assignedRep, { user: 1 }).lean() : null;
    return { open: OPEN_LEAD_STATUSES.includes(doc.status), owner: idOf(rep?.user), name: doc.name, primarySource: doc.primarySource };
  },

  async onCall() {
    const doc = await LeadAlertConfig.findById('default').lean();
    return {
      userId: doc?.onCallUser ? String(doc.onCallUser) : null,
      name: doc?.onCallName ?? '',
      updatedAt: doc?.updatedAt ?? null,
      updatedByName: doc?.updatedByName ?? '',
    };
  },

  setOnCall(person, by) {
    return LeadAlertConfig.findByIdAndUpdate(
      'default',
      { $set: {
        onCallUser: person?._id ?? null, onCallName: String(person?.name || '').slice(0, 100),
        updatedBy: by?._id ?? null, updatedByName: String(by?.name || '').slice(0, 100),
      } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    ).lean();
  },
};

export default leadAlertRepository;
