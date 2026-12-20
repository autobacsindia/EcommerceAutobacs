import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * "Priya opened the Christmas notice at 10:42." One row per (announcement,
 * employee); the unique index makes a second open a no-op. Low volume (staff ×
 * notices); no TTL — HR's "who has not seen it" needs the rows to stay.
 */
const HrAnnouncementSeenSchema = new mongoose.Schema({
  announcement: { type: ObjectId, ref: 'HrAnnouncement', required: true },
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  seenAt: { type: Date, required: true },
}, { timestamps: false });

HrAnnouncementSeenSchema.index({ announcement: 1, employee: 1 }, { name: 'hr_announce_seen_unique', unique: true });
HrAnnouncementSeenSchema.index({ employee: 1, announcement: 1 }, { name: 'hr_announce_seen_employee' });

export default mongoose.models.HrAnnouncementSeen || mongoose.model('HrAnnouncementSeen', HrAnnouncementSeenSchema);
