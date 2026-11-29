import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * "Seen" tick: one row per (notice, employee), written the first time the
 * employee opens the notice. The unique index makes a repeat open (or two
 * phones at once) a no-op, so HrAnnouncement.readCount counts people, not opens.
 * No TTL: a read receipt is a record HR may ask about later.
 */
const HrAnnouncementReadSchema = new mongoose.Schema({
  announcement: { type: ObjectId, ref: 'HrAnnouncement', required: true },
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  readAt: { type: Date, required: true, default: () => new Date() },
}, { timestamps: false });

HrAnnouncementReadSchema.index({ announcement: 1, employee: 1 }, { name: 'hr_announce_read_unique', unique: true });
HrAnnouncementReadSchema.index({ employee: 1, announcement: 1 }, { name: 'hr_announce_read_employee' });

export default mongoose.models.HrAnnouncementRead || mongoose.model('HrAnnouncementRead', HrAnnouncementReadSchema);
