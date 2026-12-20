import mongoose from 'mongoose';

/**
 * New-lead phone alerts (services/leadAutoAssign/leadAlerts.js): who was told about
 * which lead, and the one reminder each of them may still get. Small string-keyed
 * documents, so every rule is enforced by the primary key alone and the collection
 * needs no secondary index (nothing to build in production):
 *
 *   a|<source>|<leadId>|<userId>   this person was alerted about this lead. Insert-only:
 *                                  a second insert fails on the key, so a lead reaches
 *                                  a person at most once, across sweeps and replicas.
 *   r|<source>|<leadId>|<userId>   that person's ONE reminder, still pending. Created only
 *                                  by the insert that won the `a|` key above, so it can
 *                                  exist once; deleted when sent, when the person opens
 *                                  the lead, or when it no longer applies. Pending
 *                                  reminders are read as an _id range ('r|' … 'r}'), which
 *                                  touches only the few still waiting.
 *   u|<source>|<leadId>            the "nobody has this lead yet" alert went out for it.
 *   state                          when these alerts started: leads from before are never
 *                                  alerted (no flood of the backlog at go-live).
 *
 * `source` is 'meta' (MetaLead) or 'website' (Lead: website signals, Instagram comments).
 */
const LeadAlertSchema = new mongoose.Schema(
  {
    _id: { type: String },
    source: { type: String, enum: ['meta', 'website'] },
    lead: { type: mongoose.Schema.Types.ObjectId },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    /** Why this person: 'owner' (the lead is theirs), 'team' (unassigned, office hours), 'oncall' (unassigned, after hours). */
    why: { type: String, enum: ['owner', 'team', 'oncall'] },
    /** r| only: when the reminder is due (office minutes after the alert). */
    dueAt: { type: Date },
    /** state only. */
    since: { type: Date },
    at: { type: Date },
  },
  { versionKey: false, collection: 'leadalerts' },
);

export default mongoose.models.LeadAlert || mongoose.model('LeadAlert', LeadAlertSchema);
