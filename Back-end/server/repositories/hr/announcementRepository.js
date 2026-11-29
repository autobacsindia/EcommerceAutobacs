/**
 * Data access for notices (HrAnnouncement + HrAnnouncementRead) and the small
 * people lookups the staff app's daily screens need. Rules live in
 * services/hr/announcements.js and services/hr/people.js.
 */
import HrAnnouncement from '../../models/hr/HrAnnouncement.js';
import HrAnnouncementRead from '../../models/hr/HrAnnouncementRead.js';
import EmployeeProfile from '../../models/hr/EmployeeProfile.js';
import User from '../../models/User.js';

const announcementRepository = {
  create: (doc) => HrAnnouncement.create(doc),
  findLive: (id) => HrAnnouncement.findOne({ _id: id, deletedAt: null }).lean(),
  findByClientRequest: (createdBy, clientRequestId) => HrAnnouncement.findOne({ createdBy, clientRequestId }).lean(),
  page: (query, { sort, limit }) => HrAnnouncement.find(query).sort(sort).limit(limit).lean(),
  countPinned: () => HrAnnouncement.countDocuments({ deletedAt: null, pinned: true }),
  setPinned: (id, pinned) => HrAnnouncement.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { pinned } },
    { new: true },
  ).lean(),
  softDelete: (id, actorId, at = new Date()) => HrAnnouncement.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { deletedAt: at, deletedBy: actorId, pinned: false } },
    { new: true },
  ).lean(),

  /** Insert the first read; a repeat throws E11000 (the caller treats it as "already read"). */
  createRead: (announcement, employee, readAt = new Date()) => HrAnnouncementRead.create({ announcement, employee, readAt }),
  readsBy: (employee, announcementIds) => HrAnnouncementRead.find({ employee, announcement: { $in: announcementIds } })
    .select('announcement readAt').lean(),
  readsOf: (announcementIds) => HrAnnouncementRead.find({ announcement: { $in: announcementIds } })
    .select('announcement employee readAt').lean(),

  /**
   * Current employees, whitelisted fields only. Bounded: the company is tens of
   * people; the cap only stops a runaway, it is never a page boundary.
   */
  currentPeople: (statuses, select, cap = 2000) => EmployeeProfile.find({ status: { $in: statuses } })
    .select(select).sort({ name: 1, _id: 1 }).limit(cap).lean(),
  directoryPage: (query, { sort, limit }) => EmployeeProfile.find(query)
    .select('name team designation workPhone user').sort(sort).limit(limit).lean(),
  /** Profile photos live on the login (User.avatar). Only the URL is read. */
  avatars: async (userIds) => {
    if (!userIds.length) return new Map();
    const rows = await User.find({ _id: { $in: userIds } }).select('avatar.url').lean();
    return new Map(rows.map((u) => [String(u._id), u.avatar?.url || '']));
  },
};

export default announcementRepository;
