import mongoose from 'mongoose';

/**
 * The wording of the installation-date email, as the admin last saved it. One document
 * (_id "default", so no index is needed); absent = the built-in wording
 * (utils/installerMessage.js, which also says what the {words} in brackets mean).
 */
const wording = () => ({
  type: new mongoose.Schema({
    subject: { type: String, required: true, maxlength: 150 },
    body: { type: String, required: true, maxlength: 2000 },
  }, { _id: false }),
  default: null,
});

const InstallerMessageConfigSchema = new mongoose.Schema({
  _id: { type: String, default: 'default' },
  first: wording(),
  changed: wording(),
  /** Bumped by every save: an old screen never overwrites a newer wording. */
  rev: { type: Number, default: 0 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedByName: { type: String, default: '' },
}, { timestamps: true, versionKey: false, collection: 'installermessageconfig' });

export default mongoose.models.InstallerMessageConfig
  || mongoose.model('InstallerMessageConfig', InstallerMessageConfigSchema);
