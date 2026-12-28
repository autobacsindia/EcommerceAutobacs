/** Company holidays (models/hr/HrHoliday.js). */
import HrHoliday from '../../models/hr/HrHoliday.js';

const holidayRepository = {
  findById: (id) => HrHoliday.findById(id).lean(),
  findByIds: (ids) => HrHoliday.find({ _id: { $in: ids } }).lean(),
  create: async (doc, session = null) => {
    const [row] = await HrHoliday.create([doc], session ? { session } : {});
    return row.toObject();
  },
  /** Compare-and-set on `updatedAt`: null = changed or deleted since it was read. */
  updateIfSame: (id, updatedAt, set, session = null) => HrHoliday.findOneAndUpdate({ _id: id, updatedAt }, { $set: set }, { new: true, runValidators: true, session }).lean(),
  /** Everything on the list in [from, to]: optional holidays and home days too (the calendar). */
  allInRange: (from, to) => HrHoliday.find({ date: { $gte: from, $lte: to } }).select('date name kind sites optional updatedAt').sort({ date: 1 }).limit(400).lean(),
  deleteById: (id, session = null) => HrHoliday.findOneAndDelete({ _id: id }, { session }).lean(),
  page: (query, { sort, limit }) => HrHoliday.find(query).select('date year name kind sites optional updatedAt').sort(sort).limit(limit).lean(),
  /** Days off in [from, to]: no optional holidays, no home days (bounded: at most a year's worth). */
  inRange: (from, to) => HrHoliday.find({ date: { $gte: from, $lte: to }, optional: false, kind: { $ne: 'work_from_home' } })
    .select('date name sites').sort({ date: 1 }).limit(400).lean(),
  /** Days off and home days in [from, to] in one read; `kind` tells them apart. No optional holidays. */
  specialInRange: (from, to) => HrHoliday.find({ date: { $gte: from, $lte: to }, optional: false })
    .select('date name kind sites').sort({ date: 1 }).limit(400).lean(),
};

export default holidayRepository;
