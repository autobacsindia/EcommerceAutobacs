import crypto from 'crypto';
import surveyResponseRepository from '../repositories/surveyResponseRepository.js';
import {
  YEAR_END_SURVEY_ID,
  SURVEY_PEOPLE,
  WORK_FREQUENCIES,
  SURVEY_TEXT_MAX,
  SURVEY_MIN_RESPONSES_FOR_TEXT,
  SURVEY_RESULTS_READ_CAP,
} from '../config/yearEndSurvey.js';

/**
 * Anonymous year-end staff survey: validate + store one answer sheet, and roll the
 * sheets up for the admin results screen.
 *
 * The caller (routes/surveys.js) passes ONLY the request body — never `req` — so
 * nothing identifying (user, IP, headers) can reach this file.
 */

export class SurveyInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SurveyInputError';
    this.statusCode = 400;
  }
}

const fail = (msg) => {
  throw new SurveyInputError(msg);
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function intIn(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${label} must be a whole number from ${min} to ${max}`);
  return value;
}

function cleanText(value, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(`${label} must be text`);
  const t = value.trim();
  if (t.length > SURVEY_TEXT_MAX) fail(`${label} is too long (max ${SURVEY_TEXT_MAX} characters)`);
  return t;
}

/** The phone's token: 16–128 url-safe chars (the page sends a UUID). */
const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(`${YEAR_END_SURVEY_ID}:${token}`).digest('hex');
}

/** Today's date in India, YYYY-MM-DD — the only "when" a reply keeps. */
export function istDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

/**
 * Turn an untrusted body into exactly the fields we store. Anything not named
 * here is dropped, so a client can't smuggle an identifier in.
 */
export function parseSubmission(body) {
  if (!isObj(body)) fail('Invalid survey reply');
  const { deviceToken, company, people } = body;
  if (typeof deviceToken !== 'string' || !TOKEN_RE.test(deviceToken)) fail('Invalid device token');
  if (!isObj(company)) fail('Company answers are missing');
  if (!Array.isArray(people)) fail('People answers are missing');

  const cleanCompany = {
    overall: intIn(company.overall, 1, 5, 'Overall rating'),
    missionClarity: intIn(company.missionClarity, 1, 5, 'Mission clarity'),
    best: cleanText(company.best, 'Best thing'),
    change: cleanText(company.change, 'One change'),
    recommend: intIn(company.recommend, 0, 10, 'Recommend score'),
  };

  const byKey = new Map();
  for (const p of people) {
    if (!isObj(p) || typeof p.key !== 'string') fail('Invalid person answer');
    if (byKey.has(p.key)) fail('A person was answered twice');
    byKey.set(p.key, p);
  }
  const known = new Set(SURVEY_PEOPLE.map((p) => p.key));
  for (const key of byKey.keys()) if (!known.has(key)) fail('Unknown person in answers');

  const cleanPeople = SURVEY_PEOPLE.map(({ key, name }) => {
    const p = byKey.get(key);
    if (!p) fail(`Answers for ${name} are missing`);
    if (!WORK_FREQUENCIES.includes(p.frequency)) fail(`How often you worked with ${name} is missing`);
    // "Never" skips the rest — store nothing else for that person, whatever was sent.
    if (p.frequency === 'never') return { key, frequency: 'never' };
    return {
      key,
      frequency: p.frequency,
      supportive: intIn(p.supportive, 1, 5, `${name}: supportive`),
      reliable: intIn(p.reliable, 1, 5, `${name}: reliable`),
      best: cleanText(p.best, `${name}: best thing`),
      better: cleanText(p.better, `${name}: could do better`),
    };
  });

  return { deviceToken, company: cleanCompany, people: cleanPeople };
}

/**
 * Store one reply. Returns { duplicate: true } (and stores nothing) when this
 * phone already answered — the unique index makes that race-safe.
 */
export async function submitSurvey(body, now = new Date()) {
  const { deviceToken, company, people } = parseSubmission(body);
  try {
    await surveyResponseRepository.create({
      survey: YEAR_END_SURVEY_ID,
      day: istDay(now),
      deviceHash: hashDeviceToken(deviceToken),
      company,
      people,
    });
    return { duplicate: false };
  } catch (err) {
    if (err?.code === 11000) return { duplicate: true };
    throw err;
  }
}

// ── Results ──────────────────────────────────────────────────────────────────

const round1 = (n) => Math.round(n * 10) / 10;
const avg = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

function distribution(values, min, max) {
  const d = {};
  for (let i = min; i <= max; i += 1) d[i] = 0;
  for (const v of values) d[v] += 1;
  return d;
}

/** Fisher–Yates with a crypto RNG: written answers come back in no meaningful order. */
function shuffled(xs) {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const nonEmpty = (xs) => xs.filter((t) => typeof t === 'string' && t.length > 0);

/**
 * Text answers, or null ("hidden") when fewer than the minimum people answered
 * that section — a single reply could otherwise be traced to its author.
 */
const gatedText = (answeredCount, texts) => (answeredCount >= SURVEY_MIN_RESPONSES_FOR_TEXT ? shuffled(nonEmpty(texts)) : null);

export function summarise(rows) {
  const total = rows.length;
  const c = rows.map((r) => r.company);
  const recommend = c.map((x) => x.recommend);
  const promoters = recommend.filter((v) => v >= 9).length;
  const detractors = recommend.filter((v) => v <= 6).length;

  const company = {
    overall: { average: avg(c.map((x) => x.overall)), distribution: distribution(c.map((x) => x.overall), 1, 5) },
    missionClarity: { average: avg(c.map((x) => x.missionClarity)), distribution: distribution(c.map((x) => x.missionClarity), 1, 5) },
    recommend: {
      average: avg(recommend),
      distribution: distribution(recommend, 0, 10),
      promoters,
      passives: total - promoters - detractors,
      detractors,
      // eNPS = % promoters (9–10) − % detractors (0–6), −100…+100.
      enps: total ? Math.round(((promoters - detractors) / total) * 100) : null,
    },
    best: gatedText(total, c.map((x) => x.best)),
    change: gatedText(total, c.map((x) => x.change)),
  };

  const people = SURVEY_PEOPLE.map(({ key, name }) => {
    const answers = rows.map((r) => (r.people || []).find((p) => p.key === key)).filter(Boolean);
    const worked = answers.filter((p) => p.frequency !== 'never');
    const frequency = Object.fromEntries(WORK_FREQUENCIES.map((f) => [f, answers.filter((p) => p.frequency === f).length]));
    return {
      key,
      name,
      frequency,
      ratedBy: worked.length,
      supportive: { average: avg(worked.map((p) => p.supportive)), distribution: distribution(worked.map((p) => p.supportive), 1, 5) },
      reliable: { average: avg(worked.map((p) => p.reliable)), distribution: distribution(worked.map((p) => p.reliable), 1, 5) },
      best: gatedText(worked.length, worked.map((p) => p.best)),
      better: gatedText(worked.length, worked.map((p) => p.better)),
    };
  });

  return { survey: YEAR_END_SURVEY_ID, total, minForText: SURVEY_MIN_RESPONSES_FOR_TEXT, company, people };
}

export async function getSurveyResults() {
  const rows = await surveyResponseRepository.listAnswers(YEAR_END_SURVEY_ID, SURVEY_RESULTS_READ_CAP);
  return summarise(rows);
}
