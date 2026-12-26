/** HR audit log (models/hr/HrAuditLog.js): append-only. */
import HrAuditLog from '../../models/hr/HrAuditLog.js';

const hrAuditRepository = {
  /** Insert one row; joins the caller's transaction when `session` is given. */
  append: async (doc, session = null) => {
    const [row] = await HrAuditLog.create([doc], session ? { session } : {});
    return row;
  },
  listForSubject: (subjectId, { limit = 50 } = {}) => HrAuditLog.find({ subject: subjectId })
    .sort({ createdAt: -1, _id: -1 }).limit(Math.min(limit, 200)).lean(),

  /**
   * What changed on the company calendar from HR's side, newest first: holidays, a month's salary
   * date, and leave / on-duty / home days that got onto the calendar or came off it.
   */
  calendarChanges: (after, limit) => HrAuditLog.find({
    $and: [
      { $or: [
        { entity: 'HrHoliday' },
        { entity: 'HrSettings', 'changes.field': 'paydayOverrides' },
        { entity: { $in: ['LeaveRequest', 'OnDutyRequest'] }, $or: [
          { changes: { $elemMatch: { field: 'status', to: 'approved' } } },
          { changes: { $elemMatch: { field: 'status', from: 'approved', to: 'cancelled' } } },
          { action: { $in: ['on_duty.added', 'work_from_home.added'] } },
        ] },
      ] },
      ...(after ? [{ $or: [{ createdAt: { $lt: after.at } }, { createdAt: after.at, _id: { $lt: after.id } }] }] : []),
    ],
  }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
};

export default hrAuditRepository;
