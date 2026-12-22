import mongoose from 'mongoose';

/**
 * QrScanDay — how many times a campaign's link was opened, per source per day (IST).
 * One counter row a day, never one row per scan (repo rule: no per-request inserts).
 * These are VISITS: one person scanning twice counts twice. No IP or device is stored.
 */
const QrScanDaySchema = new mongoose.Schema({
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'QrCampaign', required: true },
  day: { type: String, required: true }, // YYYY-MM-DD, IST
  source: { type: String, required: true },
  scans: { type: Number, default: 0 },
});

QrScanDaySchema.index({ campaign: 1, day: 1, source: 1 }, { unique: true, name: 'qrscan_day_unique' });

export default mongoose.model('QrScanDay', QrScanDaySchema);
