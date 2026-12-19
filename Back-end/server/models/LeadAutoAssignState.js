import mongoose from 'mongoose';

/**
 * When automatic lead hand-out started (services/leadAutoAssign). Written once, by
 * the first sweep ($setOnInsert), so leads from before go-live are never handed out:
 * the owner chose "new leads only" (2026-12-19) for the untaken backlog.
 * Delete the document to move the start to the next sweep.
 */
const LeadAutoAssignStateSchema = new mongoose.Schema(
  {
    _id: { type: String },
    since: { type: Date, required: true },
  },
  { versionKey: false, timestamps: true },
);

export default mongoose.models.LeadAutoAssignState || mongoose.model('LeadAutoAssignState', LeadAutoAssignStateSchema);
