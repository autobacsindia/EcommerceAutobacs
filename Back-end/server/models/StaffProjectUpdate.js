import mongoose from 'mongoose';
import { FileSchema } from './StaffTask.js';

/**
 * One update on a staff project (models/StaffProject.js): words, photos and
 * videos — "Bumper fitted, see the video". The project's running record, newest
 * first. Its own collection, so a long-running job never grows the project
 * document every list reads, and updates page with a keyset cursor.
 *
 * Who may read them is the project's own visibility
 * (services/staffProjectService.js). Files live in the private bucket under
 * `projects/<projectId>/` and are read back only through the access-checked
 * route (services/staffProjectUpdateService.js).
 *
 * Deleting is soft for the words (kept for the record, never sent to a
 * browser) and HARD for the files: a photo someone removed is gone from
 * storage, not just hidden.
 *
 * Editing keeps the record too: each edit pushes what the update said before
 * (words and file names) onto `history` (the last HISTORY_MAX), bumps `rev`
 * (so two people editing at once cannot overwrite each other) and stamps
 * `editedAt`, which the feed shows as "edited".
 */
export const HISTORY_MAX = 20;

const HistorySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '' },
  /** What the update said before this edit. */
  text: { type: String, default: '' },
  files: { type: [String], default: undefined },
}, { _id: false });

const StaffProjectUpdateSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffProject', required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    /** Formatted text (utils/richText.js); empty only when the update is files alone. */
    text: { type: String, default: '', maxlength: 120000 }, // words ≤ STAFF_LONG_TEXT_MAX (20,000); markup up to 6×
    /** The words without formatting, for search. Absent on updates posted before search existed. */
    plain: { type: String, default: undefined, maxlength: 40000 },
    attachments: { type: [FileSchema], default: undefined },
    /** The browser's id for this post, so a double-tapped "Post" saves once. */
    clientId: { type: String, default: undefined, maxlength: 64 },
    /** Edits so far; an edit must name the rev it started from. */
    rev: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    editedByName: { type: String, default: '' },
    history: { type: [HistorySchema], default: undefined },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'staffprojectupdates' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same names.
StaffProjectUpdateSchema.index({ project: 1, _id: -1 }, { name: 'staff_project_update_project' });
StaffProjectUpdateSchema.index(
  { by: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_project_update_client_id' },
);

export default mongoose.models.StaffProjectUpdate || mongoose.model('StaffProjectUpdate', StaffProjectUpdateSchema);
