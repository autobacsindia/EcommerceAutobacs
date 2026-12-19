import mongoose from 'mongoose';

/**
 * A lead's automatic hand-out (services/leadAutoAssign), on both Lead and MetaLead.
 * Absent = never auto-assigned (made before go-live, or taken by hand first). Set
 * once, by the compare-and-set that gives the lead its first owner, so a lead is
 * handed out at most once however many sweeps or replicas run.
 */
const AutoAssignSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true }, // when the current owner got it
    // Untouched by then → moved on (office time). Null once nothing is pending any more
    // (touched, moved by a person, or the last round missed and the head told).
    dueAt: { type: Date, default: null },
    round: { type: Number, required: true, min: 1 }, // 1 = first owner, 2 = after one move
    // Everyone it was given to, in order: a move never goes back to one of them.
    tried: { type: [mongoose.Schema.Types.ObjectId], ref: 'User', default: [] },
    // Last round missed too: the GTM head was told (once). Nothing moves after this.
    headAlertedAt: { type: Date, default: null },
    // Touched, released or moved by a person: the sweep leaves it alone for good.
    settledAt: { type: Date, default: null },
  },
  { _id: false },
);

export default AutoAssignSchema;
