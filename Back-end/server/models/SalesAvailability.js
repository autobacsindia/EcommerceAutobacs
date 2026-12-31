import mongoose from 'mongoose';

/**
 * What a salesperson set about taking customer calls (services/calls/availability.js).
 * One row per person; no row = never set = available. Only what a PERSON chose is stored:
 * leave, office hours and clock-in are read live from HR, so they can never go stale here.
 */
export const AVAILABILITY = Object.freeze({ AVAILABLE: 'available', BUSY: 'busy', OFFLINE: 'offline' });

const salesAvailabilitySchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // the salesperson: one row each
  status: { type: String, enum: Object.values(AVAILABILITY), default: AVAILABILITY.AVAILABLE, required: true },
  // Busy and offline always end by themselves: a forgotten switch must not silence a
  // phone for days. null = available.
  until: { type: Date, default: null },
  setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  setByName: { type: String, default: '', maxlength: 100 },
  setAt: { type: Date, default: null },
  // What Exotel was last told (services/calls/exotelAgents.js), so it is told only of changes.
  exotel: {
    available: { type: Boolean, default: null },
    at: { type: Date, default: null },
  },
}, { timestamps: true, versionKey: false });

export default mongoose.model('SalesAvailability', salesAvailabilitySchema);
