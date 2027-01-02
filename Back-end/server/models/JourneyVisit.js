import mongoose from 'mongoose';
import { AREAS, DEVICES, OUTCOMES, REASONS, SOURCES, STAGES, VISIT_TYPES } from '../config/journey.js';

/**
 * One finished visit to the website (services/journey/foldVisit.js), kept 90 days.
 *
 * `visitor` and `user` are set only for someone who agreed to be remembered. No names,
 * contact details, addresses or payment details, ever.
 *
 * Indexes are built by scripts/create-journey-indexes.js: prod runs with autoIndex off.
 */
const searchSchema = new mongoose.Schema({ q: String, n: { type: Number, default: null } }, { _id: false });
const problemSchema = new mongoose.Schema({ kind: String, code: String, technical: Boolean }, { _id: false });

/** One page (`p`, seconds in front) or action, in the order they happened (services/journey/leaving.js). */
const stepSchema = new mongoose.Schema({
  k: String, p: String, sec: Number, r: String, q: String, n: Number, id: mongoose.Schema.Types.ObjectId,
}, { _id: false });

const journeyVisitSchema = new mongoose.Schema({
  _id: { type: String },
  day: { type: String, required: true }, // IST day it started
  start: { type: Date, required: true },
  end: { type: Date, required: true },
  visitor: { type: String, default: null },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  returning: { type: Boolean, default: false },
  device: { type: String, enum: DEVICES, default: 'unknown' },
  source: { type: String, enum: SOURCES, default: 'direct' },
  campaign: { type: String, default: '' },
  landing: { type: String, default: '' },
  exit: { type: String, default: '' },
  pages: { type: Number, default: 0 },
  // Visits saved before 2 January 2027 have none of the next six.
  steps: { type: [stepSchema], default: undefined },
  seconds: { type: Number, default: undefined },
  route: { type: String, default: undefined },
  did: { type: [String], default: undefined },
  exitArea: { type: String, enum: AREAS, default: undefined },
  reason: { type: String, enum: [...Object.keys(REASONS), null], default: undefined },
  pageList: { type: [String], default: [] },
  products: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  viewCounts: { type: [Number], default: undefined },
  views: { type: Number, default: 0 },
  repeatViews: { type: Boolean, default: false },
  carted: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  leftInCart: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  searches: { type: [searchSchema], default: [] },
  stage: { type: Number, min: 0, max: STAGES.length - 1, required: true },
  type: { type: Number, min: 0, max: VISIT_TYPES.length - 1, required: true },
  loginSeen: { type: Boolean, default: false },
  login: { type: String, enum: ['no', 'away', 'already', 'here'], default: 'no' },
  checkoutStep: { type: String, default: null },
  payClosed: { type: Boolean, default: false },
  outcome: { type: String, enum: [...OUTCOMES, null], default: null },
  contacted: { type: String, default: null },
  problems: { type: [problemSchema], default: [] },
  expireAt: { type: Date, required: true },
}, { collection: 'journeyvisits', versionKey: false });

journeyVisitSchema.index({ day: 1, _id: 1 }, { name: 'day_1__id_1' });
// Deleting someone's visits when they change their mind, and one person's history.
journeyVisitSchema.index({ visitor: 1 }, { name: 'visitor_1', partialFilterExpression: { visitor: { $type: 'string' } } });
journeyVisitSchema.index(
  { expireAt: 1 },
  { name: 'expireAt_ttl', expireAfterSeconds: 0, partialFilterExpression: { expireAt: { $type: 'date' } } },
);

export default mongoose.models.JourneyVisit || mongoose.model('JourneyVisit', journeyVisitSchema);
