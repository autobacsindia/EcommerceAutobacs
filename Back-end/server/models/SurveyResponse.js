import crypto from 'crypto';
import mongoose from 'mongoose';
import { SURVEY_PERSON_KEYS, WORK_FREQUENCIES, SURVEY_TEXT_MAX } from '../config/yearEndSurvey.js';

/**
 * One anonymous answer sheet for a staff survey (config/yearEndSurvey.js).
 *
 * Anonymity is enforced by what this schema CANNOT hold:
 *   - no user / name / email / IP / user-agent field (strict schema drops extras)
 *   - no timestamps: `day` is the date only, so a reply can't be matched to the
 *     minute someone was seen with their phone out
 *   - `_id` is a random UUID, not an ObjectId — an ObjectId embeds its creation
 *     second, which would quietly bring the exact time back
 *
 * `deviceHash` = sha256(surveyId + the phone's own random token). It only lets the
 * server refuse a second reply from the same phone; it maps to no person.
 */

const rating = (min, max) => ({ type: Number, min, max, validate: Number.isInteger });
// No default: a "never" person keeps only key + frequency, with no empty text fields.
const text = { type: String, trim: true, maxlength: SURVEY_TEXT_MAX };

const PersonAnswerSchema = new mongoose.Schema(
  {
    key: { type: String, enum: SURVEY_PERSON_KEYS, required: true },
    frequency: { type: String, enum: WORK_FREQUENCIES, required: true },
    // Absent when frequency is "never" (the survey skips the rest of that person).
    supportive: rating(1, 5),
    reliable: rating(1, 5),
    best: text,
    better: text,
  },
  { _id: false },
);

const SurveyResponseSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    survey: { type: String, required: true },
    /** YYYY-MM-DD (IST). Deliberately no time of day. */
    day: { type: String, required: true },
    deviceHash: { type: String, required: true },
    company: {
      overall: { ...rating(1, 5), required: true },
      missionClarity: { ...rating(1, 5), required: true },
      best: text,
      change: text,
      recommend: { ...rating(0, 10), required: true },
    },
    people: { type: [PersonAnswerSchema], default: [] },
  },
  { timestamps: false, versionKey: false, strict: 'throw' },
);

// One reply per phone per survey; also the results read's index (prefix on `survey`).
SurveyResponseSchema.index({ survey: 1, deviceHash: 1 }, { unique: true, name: 'survey_device_unique' });

export default mongoose.models.SurveyResponse || mongoose.model('SurveyResponse', SurveyResponseSchema);
