import CalendarEvent from '../models/CalendarEvent.js';
import { HISTORY_KEPT } from '../config/salesCalendar.js';

/** Data access for the sales calendar's own events. Who may do what: services/salesCalendar/access.js. */
const LIST_FIELDS = { history: 0, clientId: 0, description: 0, outcomeNote: 0 };
const push = (entry) => ({ history: { $each: [entry], $slice: -HISTORY_KEPT } });

const calendarEventRepository = {
  create: async (doc) => (await CalendarEvent.create(doc)).toObject(),
  findByClientId: (createdBy, clientId) => CalendarEvent.findOne({ createdBy, clientId }).lean(),
  findLive: (id) => CalendarEvent.findOne({ _id: id, deletedAt: null }).lean(),

  /** Events on the days [from, to] that match `scope` (access.js scopeQuery). */
  inRange: (from, to, scope, limit) => CalendarEvent.find({ day: { $gte: from, $lte: to }, deletedAt: null, ...scope }, LIST_FIELDS)
    .sort({ day: 1, _id: 1 }).limit(limit).lean(),

  /** Compare-and-set on `rev`: null means someone else saved (or deleted it) first. */
  update: (id, rev, set, entry) => CalendarEvent.findOneAndUpdate(
    { _id: id, rev, deletedAt: null },
    { $set: set, $inc: { rev: 1 }, $push: push(entry) },
    { new: true, runValidators: true },
  ).lean(),

  // -- reminders (services/salesCalendar/reminders.js) --
  dueReminders: (now, limit) => CalendarEvent.find(
    { remindAt: { $type: 'date', $lte: now }, deletedAt: null, status: 'open' },
    { title: 1, day: 1, startTime: 1, assignees: 1, wholeTeam: 1, createdBy: 1, remindAt: 1, category: 1 },
  ).sort({ remindAt: 1 }).limit(limit).lean(),

  /** Take one reminder: true for exactly one caller, however many sweeps run. */
  async claimReminder(id, remindAt) {
    const res = await CalendarEvent.updateOne({ _id: id, remindAt, deletedAt: null, status: 'open' }, { $set: { remindAt: null } });
    return res.modifiedCount === 1;
  },
};

export default calendarEventRepository;
