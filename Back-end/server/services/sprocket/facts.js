import factsRepo from '../../repositories/sprocketFactRepository.js';
import { STAFF_TEAM_LABELS, isStaffTeam } from '../../config/staff.js';
import {
  MAX_FACTS, FACTS_IN_PROMPT_MAX_CHARS, FACT_STALE_DAYS, FACT_TOPICS, FACT_TOPIC_VALUES, FACT_LIMITS,
} from '../../config/sprocket.js';

/**
 * Sprocket's business-facts sheet: short, admin-maintained answers about the
 * business (delivery, COD, returns, warranty, fitting, store, payments, GST).
 *
 * Two ways in for the model:
 *   - while the sheet is small, the whole active sheet is a system block in the
 *     CACHED prefix (factsPromptBlock) — no tool round, no added latency;
 *   - always, the read-only `business_facts` tool (lookupFacts), so a large
 *     sheet still works and the model has an explicit "look it up" step.
 *
 * Reads are cached in-process for a minute: every chat turn needs the sheet,
 * and it changes a few times a month. A write here clears this instance's copy
 * at once; other instances pick the change up within FACTS_CACHE_MS.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const FACTS_CACHE_MS = 60_000;

let cache = null; // { at, rows }

/** Tests only. */
export function _resetFactsCache() { cache = null; }

export async function activeFacts(now = Date.now()) {
  if (cache && now - cache.at < FACTS_CACHE_MS) return cache.rows;
  const rows = await factsRepo.listActive(MAX_FACTS);
  cache = { at: now, rows };
  return rows;
}

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const isStale = (row, now) => !row.lastCheckedAt || (new Date(now).getTime() - new Date(row.lastCheckedAt).getTime()) > FACT_STALE_DAYS * DAY_MS;
const teamLabel = (team) => STAFF_TEAM_LABELS[team] || team;

/** One fact as the model sees it. No ids, nothing per-person. */
export const factRow = (row, now = new Date()) => ({
  topic: FACT_TOPICS[row.topic] || row.topic,
  question: row.question,
  answer: row.answer,
  ownerTeam: teamLabel(row.ownerTeam),
  checked: ymd(row.lastCheckedAt),
  ...(isStale(row, now) ? { mayBeOutOfDate: true } : {}),
});

/**
 * The sheet as a system-prompt block, or null when it is empty or too big to
 * inline (then the tool is the only way in). Byte-stable for a given sheet:
 * fixed order, dates only — so the prompt cache holds until a fact changes.
 */
export function factsPromptBlock(rows, now = new Date()) {
  if (!rows?.length) return null;
  const lines = rows.map((r) => {
    const f = factRow(r, now);
    return `- [${f.topic}] Q: ${f.question} A: ${f.answer} (owner: ${f.ownerTeam}; checked ${f.checked}${f.mayBeOutOfDate ? '; may be out of date' : ''})`;
  });
  const text = [
    'Business facts sheet — kept by the admin. It is the ONLY source for delivery, COD, returns, refunds, warranty, fitting, store address and hours, payment options and GST bills. Quote an answer as written; never extend it. Name the topic as the source.',
    ...lines,
  ].join('\n');
  return text.length <= FACTS_IN_PROMPT_MAX_CHARS ? text : null;
}

const words = (q) => String(q || '').toLowerCase().split(/[^a-z0-9₹]+/).filter((w) => w.length > 2);

/**
 * The `business_facts` tool: active facts, optionally one topic and/or ranked
 * by the words of a query. Read only; every staff member may read the sheet.
 */
export async function lookupFacts(_user, input, { now = new Date() } = {}) {
  const rows = await activeFacts();
  let picked = input.topic ? rows.filter((r) => r.topic === input.topic) : rows;
  const q = words(input.query);
  if (q.length) {
    const scored = picked.map((r) => {
      const hay = `${r.question} ${r.answer} ${FACT_TOPICS[r.topic] || ''}`.toLowerCase();
      return { r, score: q.filter((w) => hay.includes(w)).length };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    picked = scored.map((x) => x.r);
  }
  const facts = picked.slice(0, 12).map((r) => factRow(r, now));
  if (!facts.length) {
    return {
      facts: [],
      none: true,
      message: 'The facts sheet has nothing on this. Do not guess: say "Not sure – ask" the team that usually handles it.',
    };
  }
  return { facts, ...(picked.length > facts.length ? { more: picked.length - facts.length } : {}) };
}

// ── admin management ────────────────────────────────────────────────────────

export class FactError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Validates and normalizes a create/update body. `partial` allows missing fields. */
export function cleanFact(body = {}, { partial = false } = {}) {
  const out = {};
  if (body.topic !== undefined || !partial) {
    if (!FACT_TOPIC_VALUES.includes(body.topic)) throw new FactError(400, 'Pick a topic');
    out.topic = body.topic;
  }
  for (const key of ['question', 'answer']) {
    if (body[key] !== undefined || !partial) {
      const v = clean(body[key], FACT_LIMITS[key] + 1);
      if (!v) throw new FactError(400, `The ${key} is empty`);
      if (v.length > FACT_LIMITS[key]) throw new FactError(400, `Keep the ${key} under ${FACT_LIMITS[key]} characters`);
      out[key] = v;
    }
  }
  if (body.ownerTeam !== undefined || !partial) {
    if (!isStaffTeam(body.ownerTeam)) throw new FactError(400, 'Pick the team that owns this fact');
    out.ownerTeam = body.ownerTeam;
  }
  if (body.active !== undefined) out.active = body.active === true;
  return out;
}

const forAdmin = (r) => ({
  id: String(r._id),
  topic: r.topic,
  question: r.question,
  answer: r.answer,
  ownerTeam: r.ownerTeam,
  lastCheckedAt: r.lastCheckedAt,
  active: r.active !== false,
  updatedAt: r.updatedAt,
});

export async function listFactsForAdmin() {
  const rows = await factsRepo.listAll(MAX_FACTS);
  return {
    facts: rows.map(forAdmin),
    topics: FACT_TOPIC_VALUES.map((value) => ({ value, label: FACT_TOPICS[value] })),
    max: MAX_FACTS,
    staleDays: FACT_STALE_DAYS,
  };
}

export async function createFact(admin, body, now = new Date()) {
  const data = cleanFact(body);
  if (await factsRepo.count() >= MAX_FACTS) throw new FactError(409, `The sheet is full (${MAX_FACTS} facts). Remove or merge some first.`);
  // A new fact is checked the moment it is written.
  const row = await factsRepo.create({ ...data, lastCheckedAt: now, updatedBy: admin?._id });
  _resetFactsCache();
  return forAdmin(row);
}

/** Editing the answer counts as checking it; a topic-only or on/off change does not. */
export async function updateFact(admin, id, body, now = new Date()) {
  const data = cleanFact(body, { partial: true });
  if (!Object.keys(data).length) throw new FactError(400, 'Nothing to change');
  const set = { ...data, updatedBy: admin?._id, ...(data.answer !== undefined || data.question !== undefined ? { lastCheckedAt: now } : {}) };
  const row = await factsRepo.update(id, set);
  if (!row) throw new FactError(404, 'Fact not found');
  _resetFactsCache();
  return forAdmin(row);
}

/** "Still true" — stamps today's date without changing the text. */
export async function markFactChecked(admin, id, now = new Date()) {
  const row = await factsRepo.update(id, { lastCheckedAt: now, updatedBy: admin?._id });
  if (!row) throw new FactError(404, 'Fact not found');
  _resetFactsCache();
  return forAdmin(row);
}

export async function deleteFact(id) {
  const ok = await factsRepo.remove(id);
  if (!ok) throw new FactError(404, 'Fact not found');
  _resetFactsCache();
}
