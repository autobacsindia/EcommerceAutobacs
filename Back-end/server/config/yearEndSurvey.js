/**
 * Year-End 2026 staff survey — the fixed question set.
 *
 * The survey is ANONYMOUS by design. Nothing here, in the model or in the route
 * may carry a user id, name, email, IP, user agent or exact time. The only
 * per-submitter value stored is a hash of a random token the phone generated
 * itself (one reply per phone); it identifies a browser, never a person.
 *
 * The question wording lives in the website (Front-end/web/src/app/thank-you-2026);
 * the backend only knows the answer keys and their allowed ranges.
 */

export const YEAR_END_SURVEY_ID = 'year-end-2026';

/** People staff give feedback on, in the order the survey shows them. */
export const SURVEY_PEOPLE = Object.freeze([
  { key: 'herald', name: 'Herald' },
  { key: 'shyam', name: 'Shyam' },
  { key: 'pathum', name: 'Pathum' },
  { key: 'sachin', name: 'Sachin' },
]);
export const SURVEY_PERSON_KEYS = Object.freeze(SURVEY_PEOPLE.map((p) => p.key));

/** "How often did you work with X?" — "never" skips the rest of that person. */
export const WORK_FREQUENCIES = Object.freeze(['daily', 'weekly', 'rarely', 'never']);

/** Longest free-text answer kept (characters). */
export const SURVEY_TEXT_MAX = 1500;

/**
 * Written answers about one person (or the company) are only shown once at
 * least this many people have answered, so a lone reply can't be traced back.
 */
export const SURVEY_MIN_RESPONSES_FOR_TEXT = 3;

/** Upper bound on replies read for the results screen (staff is tens, not thousands). */
export const SURVEY_RESULTS_READ_CAP = 5000;
