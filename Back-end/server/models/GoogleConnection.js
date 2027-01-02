import mongoose from 'mongoose';
import { GOOGLE_SERVICE_KEYS } from '../config/googleConnections.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';

/**
 * One department account, connected for one Google service, and who may use it.
 *
 *   _id       "calendar:sales@autobacsindia.com". The account and service ARE the id, so the
 *             same one can never be there twice and no extra index is needed.
 *   status    off        not connected, or disconnected by an admin
 *             connected  Google accepted the pass the last time it was used
 *             broken     Google refused it: an admin has to connect again
 *   token     Google's refresh token, encrypted (utils/fieldEncryption.js). Never selected by
 *             default, never logged, never sent to a browser.
 *   gen       goes up on every connect and disconnect. A slow answer about an older pass
 *             cannot change the state of a newer one.
 *   pending   a connect that was started and not finished: the hash of its one-time state and
 *             the encrypted PKCE verifier. Taken out by whoever finishes it, once.
 *   teams     everyone in these teams may use it, worked out live from their current team
 *   allow     people who may use it as well;  deny  people who may not, whatever their team
 *   rev       goes up on every access change; an edit names the rev it saw
 */
const { ObjectId } = mongoose.Schema.Types;
const Person = new mongoose.Schema({ user: { type: ObjectId, ref: 'User', required: true }, name: { type: String, default: '', maxlength: 120 } }, { _id: false });

const GoogleConnectionSchema = new mongoose.Schema({
  _id: { type: String, maxlength: 300 },
  account: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  service: { type: String, enum: GOOGLE_SERVICE_KEYS, required: true },

  status: { type: String, enum: ['off', 'connected', 'broken'], default: 'off', required: true },
  token: { type: String, default: null, select: false },
  gen: { type: Number, default: 0, required: true },
  connectedAt: { type: Date, default: null },
  connectedByName: { type: String, default: '' },
  lastOkAt: { type: Date, default: null },
  brokenAt: { type: Date, default: null },
  pending: {
    type: new mongoose.Schema({
      stateHash: { type: String, required: true }, verifier: { type: String, required: true }, by: { type: ObjectId, required: true }, until: { type: Date, required: true },
    }, { _id: false }),
    default: null,
    select: false,
  },

  teams: { type: [{ type: String, enum: STAFF_TEAM_VALUES }], default: [] },
  allow: { type: [Person], default: [] },
  deny: { type: [Person], default: [] },
  rev: { type: Number, default: 0, required: true },
}, { timestamps: true, collection: 'googleconnections' });

export default mongoose.models.GoogleConnection || mongoose.model('GoogleConnection', GoogleConnectionSchema);
