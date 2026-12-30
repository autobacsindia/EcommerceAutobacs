import mongoose from 'mongoose';

/**
 * Yes / No totals for one FAQ or chat (`_id` = the item id). Kept as running totals so
 * the staff page reads a few dozen small records, however many votes there are.
 * The votes themselves are in HelpfulVote, so a total can always be counted again.
 */
const helpfulTallySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  yes: { type: Number, default: 0 },
  no: { type: Number, default: 0 },
}, { timestamps: true });

export default mongoose.models.HelpfulTally || mongoose.model('HelpfulTally', helpfulTallySchema);
