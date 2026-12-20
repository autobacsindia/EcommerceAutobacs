import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_STATUSES } from '../../config/hr.js';

export { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_STATUSES };

/**
 * A notice from HR to staff ("Office closed on 25 Dec"), shown in the RV Team
 * app. Who sees it is decided ON THE SERVER from `audience` every time a list
 * is read (services/hr/announcements.js) — the app never filters.
 *
 *   audience.mode 'all'    every employee who is not exited (incl. later joiners)
 *   audience.mode 'teams'  employees whose `team` is in audience.teams
 *   audience.mode 'people' exactly audience.employees
 *
 * The attachment's bytes live in the PRIVATE bucket; reads are presigned URLs
 * minted after the same visibility check. `pushQueuedAt` is set once, on the
 * first publish: edits never send a second push.
 */
const HrAnnouncementSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  body: { type: String, required: true, trim: true, maxlength: 5000 },
  pinned: { type: Boolean, default: false },
  status: { type: String, enum: ANNOUNCEMENT_STATUSES, default: 'published' },
  audience: {
    type: new mongoose.Schema({
      mode: { type: String, enum: ANNOUNCEMENT_AUDIENCES, required: true },
      teams: { type: [String], default: [] },
      employees: { type: [{ type: ObjectId, ref: 'EmployeeProfile' }], default: [] },
    }, { _id: false }),
    required: true,
  },
  attachment: {
    type: new mongoose.Schema({
      storageKey: { type: String, required: true },
      fileName: { type: String, required: true, maxlength: 200 },
      mimeType: { type: String, required: true },
      sizeBytes: { type: Number, required: true },
    }, { _id: false }),
    default: null,
  },
  publishedAt: { type: Date, required: true },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  updatedBy: { type: ObjectId, ref: 'User', default: null },
  editedAt: { type: Date, default: null },
  archivedAt: { type: Date, default: null },
  pushQueuedAt: { type: Date, default: null },
}, { timestamps: true });

// Staff list: published, pinned first, newest first, keyset on (pinned, publishedAt, _id).
HrAnnouncementSchema.index({ status: 1, pinned: -1, publishedAt: -1, _id: -1 }, { name: 'hr_announce_status_pinned_published' });
// HR list: everything, newest first.
HrAnnouncementSchema.index({ publishedAt: -1, _id: -1 }, { name: 'hr_announce_published' });

export default mongoose.models.HrAnnouncement || mongoose.model('HrAnnouncement', HrAnnouncementSchema);
