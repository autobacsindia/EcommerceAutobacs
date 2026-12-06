import mongoose from 'mongoose';

/**
 * One person's RV Workspace notification settings: which groups of
 * notifications stay off their phone (services/workspacePush/kinds.js). A muted
 * group still lands in the in-app notification centre — only the push is
 * skipped. No row = nothing muted.
 */
const WorkspacePushPrefSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    muted: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'workspacepushprefs' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same name.
WorkspacePushPrefSchema.index({ user: 1 }, { unique: true, name: 'ws_push_pref_user' });

export default mongoose.models.WorkspacePushPref || mongoose.model('WorkspacePushPref', WorkspacePushPrefSchema);
