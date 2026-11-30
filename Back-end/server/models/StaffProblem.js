import mongoose from 'mongoose';
import { FileSchema } from './StaffTask.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';
import { STAFF_PROBLEM_STATUSES, STAFF_PROBLEM_OUTCOMES } from '../config/staffProblems.js';

/**
 * A problem a staff member ran into at work, what they tried, and how it was
 * finally solved — the team's shared know-how ("Problems" in the panel).
 *
 *   open ──(first attempt)──▶ trying ──(resolve + "how I solved it")──▶ resolved
 *     ▲                                                                   │
 *     └───────────────────────────── reopen ◀─────────────────────────────┘
 *
 * Who sees what (services/staffProblemService.js): the author and the admin
 * always; the author's team head; and EVERY staff member once it is resolved,
 * so the "how I solved it" note becomes a knowledge base. Only the author or
 * the admin may change it.
 *
 * Attempts are embedded and capped (PROBLEM_ATTEMPTS_MAX in the service): a problem is
 * a short story, not a chat, so the list never grows without bound.
 */

const AttemptSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, maxlength: 5000 },
    outcome: { type: String, enum: STAFF_PROBLEM_OUTCOMES, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { _id: true },
);

const StaffProblemSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 5000 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    /** The author's team when they reported it (null for the admin): the "department" filter and the head's view. */
    team: { type: String, enum: [...STAFF_TEAM_VALUES, null], default: null },
    status: { type: String, enum: STAFF_PROBLEM_STATUSES, default: 'open', required: true },
    attempts: { type: [AttemptSchema], default: [] },
    /** attempts.length, kept beside it so a list row needs no attempt text. */
    attemptCount: { type: Number, default: 0 },
    /** "How I solved it": required to resolve, kept as a draft when reopened. */
    resolution: { type: String, default: '', maxlength: 5000 },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reopenedAt: { type: Date, default: null },
    files: { type: [FileSchema], default: [] },
    /** The browser's id for the report, so a double-tapped "Report" saves once. */
    clientId: { type: String, default: undefined, maxlength: 64 },
  },
  { timestamps: true, collection: 'staffproblems' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same names.
// Each branch of the visibility $or has its own index, and every list sorts by _id or updatedAt.
StaffProblemSchema.index({ by: 1, _id: -1 }, { name: 'staff_problem_by' });
StaffProblemSchema.index({ status: 1, _id: -1 }, { name: 'staff_problem_status' });
StaffProblemSchema.index({ team: 1, status: 1, _id: -1 }, { name: 'staff_problem_team' });
StaffProblemSchema.index({ updatedAt: -1, _id: -1 }, { name: 'staff_problem_updated' });
StaffProblemSchema.index(
  { by: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_problem_client_id' },
);

export default mongoose.models.StaffProblem || mongoose.model('StaffProblem', StaffProblemSchema);
