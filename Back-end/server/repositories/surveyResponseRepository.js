import SurveyResponse from '../models/SurveyResponse.js';

/**
 * Anonymous staff-survey replies (models/SurveyResponse.js). Only two operations
 * exist on purpose: store one reply, and read the answer fields for the results
 * roll-up. Nothing reads or exposes `deviceHash`.
 */
const surveyResponseRepository = {
  /** Throws a duplicate-key error (code 11000) when this phone already replied. */
  create(doc) {
    return SurveyResponse.create(doc);
  },

  /** Answer fields only, bounded. */
  listAnswers(survey, limit) {
    return SurveyResponse.find({ survey }, { _id: 0, company: 1, people: 1 }).limit(limit).lean();
  },
};

export default surveyResponseRepository;
