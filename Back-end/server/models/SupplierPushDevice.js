import mongoose from 'mongoose';

/**
 * A supplier's phone running the Autobacs Partner app (Mobile/autobacs-partner)
 * that agreed to notifications (Expo push). Separate from the staff (chat, HR)
 * and customer app devices: different app, different owner.
 *
 * One row per Expo token. The token is unique, so a phone that signs in as
 * another supplier moves to them — a shared phone never shows the previous
 * supplier's updates. Sign-out removes the row; Expo answering
 * `DeviceNotRegistered` removes it at once; the push sweep removes rows the app
 * has not re-registered for STALE_DAYS (it re-registers on every launch).
 * `muted` is the phone's own choice, sent with every registration.
 */
const SupplierPushDeviceSchema = new mongoose.Schema(
  {
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    token: { type: String, required: true, maxlength: 250 },
    platform: { type: String, enum: ['ios', 'android'], required: true },
    // Kinds of update this phone turned off in the app's Settings (push.MUTABLE_KINDS).
    // The Updates tab still lists them; only the pop-up is skipped for this phone.
    muted: { type: [String], default: undefined },
  },
  { timestamps: true },
);

SupplierPushDeviceSchema.index({ token: 1 }, { unique: true, name: 'partner_push_token' });
SupplierPushDeviceSchema.index({ account: 1, updatedAt: -1 }, { name: 'partner_push_account' });
SupplierPushDeviceSchema.index({ updatedAt: 1 }, { name: 'partner_push_stale' });

export default mongoose.models.SupplierPushDevice || mongoose.model('SupplierPushDevice', SupplierPushDeviceSchema);
