/**
 * Staff panel side of the Instagram comment auto-DM (routes/instagramAutoDm.js):
 * keyword rules (create / edit / switch off — no delete), the DM log, the setup
 * status, and a list of our recent posts so staff pick reels instead of typing ids.
 *
 * Admin + marketing only (the route's adminOrMarketing). Every value the panel sends
 * is validated here; nothing it sends is trusted as-is.
 */
import mongoose from 'mongoose';
import AppError from '../../utils/AppError.js';
import repo from '../../repositories/instagramAutoDmRepository.js';
import { and, keysetPage, plainQuery } from '../../utils/listQuery.js';
import {
  instagramConfig, configStatus, DM_MAX_CHARS, RULE_NAME_MAX, KEYWORD_MAX, KEYWORDS_PER_RULE_MAX,
  MEDIA_IDS_PER_RULE_MAX, LINK_MAX, LOG_PAGE_SIZE, RULES_MAX,
} from '../../config/instagramAutoDm.js';
import { normalizeText } from './keywordMatch.js';
import { classifyGraphError } from './instagramGraphClient.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const MATCH_MODES = ['exact', 'contains'];

// ── Rules ────────────────────────────────────────────────────────────────────

const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []);

function cleanKeywords(raw) {
  const out = [];
  const seen = new Set();
  for (const k of asList(raw)) {
    const typed = String(k ?? '').trim();
    if (!typed) continue;
    if (typed.length > KEYWORD_MAX) throw fail(`A keyword can be at most ${KEYWORD_MAX} characters.`);
    const norm = normalizeText(typed);
    if (!norm) throw fail(`"${typed}" has no letters or numbers, so no comment could match it.`);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push({ typed, norm });
  }
  if (!out.length) throw fail('Add at least one keyword.');
  if (out.length > KEYWORDS_PER_RULE_MAX) throw fail(`At most ${KEYWORDS_PER_RULE_MAX} keywords per rule.`);
  return out;
}

function cleanMediaIds(raw) {
  const ids = [...new Set(asList(raw).map((v) => String(v ?? '').trim()).filter(Boolean))];
  if (ids.some((id) => !/^\d{5,30}$/.test(id))) throw fail('A post id must be the number Instagram gives it. Pick posts from the list.');
  if (ids.length > MEDIA_IDS_PER_RULE_MAX) throw fail(`At most ${MEDIA_IDS_PER_RULE_MAX} posts per rule.`);
  return ids;
}

function cleanLink(raw) {
  const link = String(raw ?? '').trim();
  if (!link) return '';
  if (link.length > LINK_MAX) throw fail(`The link can be at most ${LINK_MAX} characters.`);
  let url;
  try { url = new URL(link); } catch { throw fail('The link must be a full web address starting with https://'); }
  if (url.protocol !== 'https:') throw fail('The link must start with https://');
  return url.toString();
}

/**
 * A rule from the panel's form. `partial` (edit) only checks the fields sent.
 * @returns {object} the fields to store
 */
export function cleanRuleInput(body = {}, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const out = {};
  if (!partial || has('name')) {
    const name = String(b.name ?? '').trim();
    if (!name) throw fail('Give the rule a name.');
    if (name.length > RULE_NAME_MAX) throw fail(`The name can be at most ${RULE_NAME_MAX} characters.`);
    out.name = name;
  }
  if (!partial || has('keywords')) {
    const kws = cleanKeywords(b.keywords);
    out.keywords = kws.map((k) => k.typed);
    out.normalizedKeywords = kws.map((k) => k.norm);
  }
  if (!partial || has('matchMode')) {
    const mode = b.matchMode ?? 'contains';
    if (!MATCH_MODES.includes(mode)) throw fail('Pick "exact" or "contains".');
    out.matchMode = mode;
  }
  if (!partial || has('mediaIds')) out.mediaIds = cleanMediaIds(b.mediaIds);
  if (!partial || has('link')) out.link = cleanLink(b.link);
  if (!partial || has('message')) {
    const message = String(b.message ?? '').trim();
    if (!message) throw fail('Write the message to send.');
    out.message = message;
  }
  if (has('active')) {
    if (typeof b.active !== 'boolean') throw fail('Active must be on or off.');
    out.active = b.active;
  } else if (!partial) out.active = true;
  return out;
}

/** The message plus its link must fit Instagram's 1000 characters. */
function assertFits(message, link) {
  const total = String(message || '').length + (link ? String(link).length + 2 : 0);
  if (total > DM_MAX_CHARS) throw fail(`The message and link together can be at most ${DM_MAX_CHARS} characters (now ${total}).`);
}

const ruleView = (r) => ({
  id: String(r._id),
  name: r.name,
  keywords: r.keywords || [],
  matchMode: r.matchMode,
  mediaIds: r.mediaIds || [],
  message: r.message,
  link: r.link || '',
  active: !!r.active,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

export async function listRules() {
  return (await repo.listRules()).map(ruleView);
}

export async function createRule(actor, body) {
  const data = cleanRuleInput(body);
  assertFits(data.message, data.link);
  if ((await repo.countRules()) >= RULES_MAX) throw fail(`At most ${RULES_MAX} rules. Switch off and reuse an old one.`);
  const rule = await repo.createRule({ ...data, createdBy: actor?._id || null, updatedBy: actor?._id || null });
  return ruleView(rule);
}

export async function updateRule(actor, id, body) {
  if (!mongoose.isValidObjectId(id)) throw fail('Rule not found.', 404);
  const current = await repo.findRule(id);
  if (!current) throw fail('Rule not found.', 404);
  const data = cleanRuleInput(body, { partial: true });
  assertFits(data.message ?? current.message, data.link ?? current.link);
  const updated = await repo.updateRule(id, { ...data, updatedBy: actor?._id || null });
  if (!updated) throw fail('Rule not found.', 404);
  return ruleView(updated);
}

// ── The DM log ───────────────────────────────────────────────────────────────

export const LOG_STATUSES = ['sent', 'failed', 'skipped', 'retrying', 'sending'];
const LOG_SORTS = Object.freeze({ newest: { field: 'createdAt', dir: -1, type: 'date' } });

const logView = (r) => ({
  id: String(r._id),
  commentId: r.commentId,
  mediaId: r.mediaId || null,
  username: r.username || null,
  comment: r.text || '',
  keyword: r.keyword || '',
  ruleName: r.ruleName || '',
  status: r.status,
  reason: r.reason || null,
  errorCode: r.errorCode || null,
  attempts: r.attempts || 0,
  at: r.createdAt,
  sentAt: r.sentAt || null,
  leadId: r.lead ? String(r.lead) : null,
  leadError: r.leadError || null,
});

/** GET /instagram-autodm/log?status=&cursor= — newest first, keyset-paged. */
export async function listLog(rawQuery = {}) {
  const f = plainQuery(rawQuery);
  const status = LOG_STATUSES.includes(f.status) ? f.status : null;
  const firstPage = !f.cursor;
  const [page, counts] = await Promise.all([
    keysetPage({
      query: and(status ? { status } : {}),
      sorts: LOG_SORTS,
      sortName: 'newest',
      cursor: f.cursor,
      pageSize: LOG_PAGE_SIZE,
      find: (q, opts) => repo.listPage(q, opts),
    }),
    firstPage ? repo.countByStatus() : null,
  ]);
  const out = { rows: page.items.map(logView), nextCursor: page.nextCursor };
  if (counts) {
    out.counts = Object.fromEntries(LOG_STATUSES.map((s) => [s, 0]));
    for (const c of counts) if (c._id in out.counts) out.counts[c._id] = c.count;
  }
  return out;
}

// ── Setup status + our recent posts ─────────────────────────────────────────

export const setupStatus = () => configStatus();

/**
 * Our recent posts/reels, so staff tick them instead of typing ids. One Graph call
 * per page (25), cursor = Meta's `after`. A failure is a plain message, never a 500.
 */
export async function listRecentMedia({ after = '' } = {}, { fetchImpl = globalThis.fetch, config = instagramConfig() } = {}) {
  if (!config.accessToken || !config.igUserId) {
    return { media: [], nextCursor: null, error: 'Instagram is not connected yet (no access token on the server).' };
  }
  const params = new URLSearchParams({
    fields: 'id,caption,permalink,media_product_type,media_type,thumbnail_url,media_url,timestamp',
    limit: '25',
  });
  const cursor = String(after || '');
  if (cursor && /^[A-Za-z0-9_=-]{1,300}$/.test(cursor)) params.set('after', cursor);
  const url = `https://${config.graphHost}/${config.graphVersion}/${encodeURIComponent(config.igUserId)}/media?${params}`;
  try {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(10_000) });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok || body?.error) return { media: [], nextCursor: null, error: classifyGraphError(res.status, body).reason };
    return {
      media: (Array.isArray(body?.data) ? body.data : []).map((m) => ({
        id: String(m.id),
        caption: String(m.caption || '').slice(0, 140),
        permalink: typeof m.permalink === 'string' ? m.permalink : null,
        kind: m.media_product_type === 'REELS' ? 'reel' : String(m.media_type || 'post').toLowerCase(),
        thumbnail: typeof (m.thumbnail_url || m.media_url) === 'string' ? (m.thumbnail_url || m.media_url) : null,
        at: m.timestamp || null,
      })),
      nextCursor: body?.paging?.next && body?.paging?.cursors?.after ? String(body.paging.cursors.after) : null,
      error: null,
    };
  } catch {
    return { media: [], nextCursor: null, error: 'Could not reach Instagram. Try again in a minute.' };
  }
}
