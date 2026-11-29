import mongoose from 'mongoose';
import { STAFF_TEAM_VALUES } from '../../config/staff.js';

const { ObjectId } = mongoose.Schema.Types;

/**
 * A notice HR/admin posts to staff (Autobacs Team app → Notices).
 *
 * Audience is decided at READ time from the employee profile's team, so a new
 * joiner sees the notices meant for their team (a pinned "welcome" post, say).
 * The push goes out once, at publish, to the audience of that moment — one per
 * person, keyed `announce:<post>:<employee>` in HrNotification.
 *
 * `clientRequestId` makes create idempotent: a double-tapped "Post" or a
 * retried request finds the first row (unique per author) instead of posting twice.
 * "Read by 18/20" is counted from HrAnnouncementRead against the CURRENT
 * audience when HR looks — never a stored counter that could drift.
 */
const AttachmentSchema = new mongoose.Schema({
  kind: { type: String, enum: ['image', 'pdf'], required: true },
  storageKey: { type: String, required: true, maxlength: 300 },
  fileName: { type: String, required: true, maxlength: 160 },
  mimeType: { type: String, required: true, maxlength: 60 },
  sizeBytes: { type: Number, required: true, min: 1 },
}, { _id: false });

const HrAnnouncementSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  body: { type: String, required: true, trim: true, maxlength: 4000 },
  attachment: { type: AttachmentSchema, default: null },
  audience: {
    type: new mongoose.Schema({
      all: { type: Boolean, default: true },
      teams: { type: [{ type: String, enum: STAFF_TEAM_VALUES }], default: [] },
    }, { _id: false }),
    default: () => ({ all: true, teams: [] }),
  },
  pinned: { type: Boolean, default: false },
  publishedAt: { type: Date, required: true, default: () => new Date() },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  createdByName: { type: String, default: '', maxlength: 120 },
  clientRequestId: { type: String, required: true, maxlength: 64 },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: ObjectId, ref: 'User', default: null },
}, { timestamps: true });

HrAnnouncementSchema.index(
  { createdBy: 1, clientRequestId: 1 },
  { name: 'hr_announce_client_request', unique: true },
);
// Feed + HR list: live posts, newest first (keyset on publishedAt, _id).
HrAnnouncementSchema.index({ deletedAt: 1, pinned: 1, publishedAt: -1, _id: -1 }, { name: 'hr_announce_feed' });

export default mongoose.models.HrAnnouncement || mongoose.model('HrAnnouncement', HrAnnouncementSchema);
