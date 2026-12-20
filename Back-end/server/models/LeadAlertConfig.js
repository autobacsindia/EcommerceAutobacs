import mongoose from 'mongoose';

/**
 * Who hears about new leads outside office hours (evenings, nights, Sundays) when
 * nobody has the lead yet. One document (_id "default"); the admin picks the person
 * on the GTM report screen. Empty → the GTM head (services/leadAutoAssign/leadAlerts.js).
 */
const LeadAlertConfigSchema = new mongoose.Schema(
  {
    // One document: the primary key is the only index, nothing to build.
    _id: { type: String, default: 'default' },
    onCallUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    onCallName: { type: String, default: '', maxlength: 100 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: '', maxlength: 100 },
  },
  { timestamps: true, collection: 'leadalertconfig' },
);

export default mongoose.models.LeadAlertConfig || mongoose.model('LeadAlertConfig', LeadAlertConfigSchema);
