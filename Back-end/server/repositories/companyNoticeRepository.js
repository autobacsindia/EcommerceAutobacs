import CompanyNotice from '../models/CompanyNotice.js';

/** The calendar's outbox (models/CompanyNotice.js). */
const companyNoticeRepository = {
  /** Add a change to the waiting row, or start one. `was` and `sendAt` are the first change's. */
  add: ({ _id, event = null, sendAt, was = null, item, by, byName = '' }, session = null) => CompanyNotice.updateOne({ _id }, {
    $setOnInsert: { event, sendAt, was, tries: 0 },
    $set: { byName },
    $addToSet: { by },
    $inc: { seq: 1 },
    ...(item && { $push: { items: { $each: [item], $slice: -200 } } }),
  }, { upsert: true, session }),
  due: (now, limit) => CompanyNotice.find({ sendAt: { $lte: now } }).sort({ sendAt: 1 }).limit(limit).lean(),
  /** Take one for sending; null = another run has it. `until`: when it is tried again if we never finish. */
  claim: (row, until) => CompanyNotice.findOneAndUpdate({ _id: row._id, sendAt: row.sendAt }, { $set: { sendAt: until }, $inc: { tries: 1 } }, { new: true }).lean(),
  /** Put it off without counting a try. */
  putOff: (row, sendAt) => CompanyNotice.updateOne({ _id: row._id, sendAt: row.sendAt }, { $set: { sendAt } }),
  /** Sent. If it changed meanwhile, it stays, counted from what was just sent. */
  finish: async (row, { was, sendAt }) => {
    const { deletedCount } = await CompanyNotice.deleteOne({ _id: row._id, seq: row.seq });
    if (deletedCount) return;
    await CompanyNotice.updateOne({ _id: row._id }, {
      $set: { was, sendAt, tries: 0 }, ...(row.items?.length && { $pull: { items: { at: { $lte: row.items[row.items.length - 1].at } } } }),
    });
  },
};
export default companyNoticeRepository;
