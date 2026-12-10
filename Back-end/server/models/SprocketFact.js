import mongoose from 'mongoose';
import { STAFF_TEAM_VALUES } from '../config/staff.js';
import { FACT_TOPICS, FACT_TOPIC_VALUES, FACT_LIMITS } from '../config/sprocket.js';

/**
 * One row of Sprocket's business-facts sheet: a short question and the
 * one-line answer a GTM executive can read out to a customer on a call
 * ("How long does delivery take?" → "2–4 working days in Kerala, 4–7 elsewhere").
 *
 * The admin keeps these by hand (Admin → Sprocket facts). Sprocket repeats the
 * answer word for word and names the owner team when it is unsure, so each row
 * carries who owns it and when someone last checked it is still true.
 *
 * Small and bounded on purpose (config/sprocket.js MAX_FACTS): it is a sheet,
 * not a knowledge base, and while it is small the whole sheet rides in the
 * cached system prompt.
 */
export { FACT_TOPICS, FACT_TOPIC_VALUES, FACT_LIMITS };

const SprocketFactSchema = new mongoose.Schema(
  {
    topic: { type: String, enum: FACT_TOPIC_VALUES, required: true },
    question: { type: String, required: true, trim: true, maxlength: FACT_LIMITS.question },
    answer: { type: String, required: true, trim: true, maxlength: FACT_LIMITS.answer },
    ownerTeam: { type: String, enum: STAFF_TEAM_VALUES, required: true },
    lastCheckedAt: { type: Date, required: true },
    // Hidden from Sprocket without deleting it (a seasonal rule, a fact being rewritten).
    active: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

// The only reads: the active sheet in topic order, and the admin list.
SprocketFactSchema.index({ active: 1, topic: 1, _id: 1 }, { name: 'active_topic' });

export default mongoose.models.SprocketFact || mongoose.model('SprocketFact', SprocketFactSchema);
