import mongoose from 'mongoose';
import CompanyEvent from '../models/CompanyEvent.js';
import CompanyEventChange from '../models/CompanyEventChange.js';

/** Data access for the company calendar. Who may do what: services/companyCalendar/access.js. */
async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session));
  } finally {
    await session.endSession();
  }
}
const changeRow = (e, log) => ({ _id: `${e._id}:${e.rev}`, event: e._id, rev: e.rev, title: e.title, at: new Date(), ...log });

const companyEventRepository = {
  findById: (id) => CompanyEvent.findById(id).lean(),

  /** The event and its first history row together, or neither. A repeated _id throws 11000. */
  create: (doc, log) => inTransaction(async (session) => {
    const [row] = await CompanyEvent.create([doc], { session });
    const e = row.toObject();
    await CompanyEventChange.create([changeRow(e, log)], { session });
    return e;
  }),

  /** Compare-and-set on `rev`; null = someone else saved first. The history row commits with it. */
  update: (id, rev, set, log) => inTransaction(async (session) => {
    const e = await CompanyEvent.findOneAndUpdate(
      { _id: id, rev, status: 'live' }, { $set: set, $inc: { rev: 1 } }, { new: true, runValidators: true, session },
    ).lean();
    if (e) await CompanyEventChange.create([changeRow(e, log)], { session });
    return e;
  }),

  /** Live events that can fall in [from, to] and match `scope`. */
  inRange: (from, to, scope, limit) => CompanyEvent.find({ status: 'live', lastDay: { $gte: from }, firstDay: { $lte: to }, ...scope }, { description: 0 })
    .sort({ firstDay: 1, _id: 1 }).limit(limit).lean(),

  /** One event's history, newest first. `beforeRev`: the last rev already shown. */
  changesOf: (event, beforeRev, limit) => CompanyEventChange.find({ event, ...(beforeRev == null ? {} : { rev: { $lt: beforeRev } }) })
    .sort({ rev: -1 }).limit(limit).lean(),
};

export default companyEventRepository;
