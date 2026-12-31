import mongoose from 'mongoose';
import CompanyCalendar from '../models/CompanyCalendar.js';
import CompanyEvent from '../models/CompanyEvent.js';
import { CALENDAR_LOG_MAX } from '../config/companyCalendar.js';

/** What an event takes from its calendar. */
export const sharedFields = (c) => ({ audience: c.audience, editors: c.editors, ownerTeam: c.ownerTeam });

/** Data access for the shared calendars. Who may do what: services/companyCalendar/calendars.js. */
const companyCalendarRepository = {
  create: async (doc) => (await CompanyCalendar.create(doc)).toObject(),
  findById: (id) => CompanyCalendar.findById(id).lean(),
  openOnes: (scope, limit) => CompanyCalendar.find({ closedAt: null, ...scope }, { log: 0 }).sort({ name: 1, _id: 1 }).limit(limit).lean(),
  countOpen: () => CompanyCalendar.countDocuments({ closedAt: null }),

  /**
   * Compare-and-set on `rev`, with its events in the same transaction: nobody keeps seeing an
   * event after they were taken off its calendar. null = someone else saved first.
   */
  async update(id, rev, set, entry) {
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => {
        const c = await CompanyCalendar.findOneAndUpdate(
          { _id: id, rev }, { $set: set, $inc: { rev: 1 }, $push: { log: { $each: [entry], $slice: -CALENDAR_LOG_MAX } } }, { new: true, runValidators: true, session },
        ).lean();
        if (!c) return null;
        // Not a change to the events themselves: no rev, no history row, no message.
        await CompanyEvent.updateMany({ calendar: id }, { $set: sharedFields(c) }, { session, timestamps: false });
        if (set.closedAt) await CompanyEvent.updateMany({ calendar: id, status: 'live' }, { $set: { status: 'closed' } }, { session, timestamps: false });
        else if (set.closedAt === null) await CompanyEvent.updateMany({ calendar: id, status: 'closed' }, { $set: { status: 'live' } }, { session, timestamps: false });
        return c;
      });
    } finally {
      await session.endSession();
    }
  },

  /** The open calendar as it is now, held until `session` commits, so its sharing cannot change halfway. null = closed. */
  hold: (id, session) => CompanyCalendar.findOneAndUpdate({ _id: id, closedAt: null }, { $set: { usedAt: new Date() } }, { new: true, session, timestamps: false }).lean(),
};

export default companyCalendarRepository;
