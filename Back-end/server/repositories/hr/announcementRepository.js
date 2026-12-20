/**
 * Data access for HR announcements (services/hr/announcements.js owns the rules).
 * Every list is bounded by the caller's limit; every read is lean.
 */
import HrAnnouncement from '../../models/hr/HrAnnouncement.js';
import HrAnnouncementSeen from '../../models/hr/HrAnnouncementSeen.js';
import EmployeeProfile from '../../models/hr/EmployeeProfile.js';

const STAFF_FIELDS = 'title body pinned publishedAt editedAt attachment status audience';

export default {
  // announcements
  findById: (id) => HrAnnouncement.findById(id).lean(),
  create: (doc) => HrAnnouncement.create(doc),
  update: (id, set) => HrAnnouncement.findByIdAndUpdate(id, { $set: set }, { returnDocument: 'after', runValidators: true }).lean(),
  /** HR list: newest first. Rides hr_announce_published. */
  pageForHr: (filter, limit) => HrAnnouncement.find(filter).sort({ publishedAt: -1, _id: -1 }).limit(limit).lean(),
  /** Staff list: pinned, newest. Rides hr_announce_status_pinned_published. */
  pageForStaff: (filter, limit) => HrAnnouncement.find(filter).select(STAFF_FIELDS)
    .sort({ pinned: -1, publishedAt: -1, _id: -1 }).limit(limit).lean(),
  recentIds: (filter, limit) => HrAnnouncement.find(filter).select('_id').sort({ publishedAt: -1 }).limit(limit).lean(),

  // seen
  seenCounts: (ids) => HrAnnouncementSeen.aggregate([
    { $match: { announcement: { $in: ids } } },
    { $group: { _id: '$announcement', n: { $sum: 1 } } },
  ]),
  seenRowsFor: (announcementId, employeeIds) => HrAnnouncementSeen
    .find({ announcement: announcementId, employee: { $in: employeeIds } }).select('employee seenAt').lean(),
  seenByEmployee: (employeeId, ids) => HrAnnouncementSeen
    .find({ employee: employeeId, announcement: { $in: ids } }).select('announcement').lean(),
  countSeenByEmployee: (employeeId, ids) => HrAnnouncementSeen.countDocuments({ employee: employeeId, announcement: { $in: ids } }),
  /** First open wins; a second open changes nothing. */
  markSeen: (announcementId, employeeId, at) => HrAnnouncementSeen.updateOne(
    { announcement: announcementId, employee: employeeId },
    { $setOnInsert: { seenAt: at } },
    { upsert: true },
  ),

  // audience (EmployeeProfile)
  countEmployees: (filter) => EmployeeProfile.countDocuments(filter),
  /** Names for the HR edit form's chosen people (≤ MAX_PEOPLE ids). */
  namesFor: (ids) => EmployeeProfile.find({ _id: { $in: ids } }).select('name team').lean(),
  audienceCursor: (filter) => EmployeeProfile.find(filter).select('_id').lean().cursor(),
  /** Bounded by the size of the company (HR seen report). */
  audiencePeople: (filter) => EmployeeProfile.find(filter).select('name team employeeCode').sort({ name: 1, _id: 1 }).lean(),
};
