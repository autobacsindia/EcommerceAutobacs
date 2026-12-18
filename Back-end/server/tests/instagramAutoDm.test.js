/**
 * Instagram comment → automatic DM + sales lead.
 *
 *   keyword matching   exact / contains, case, punctuation, emoji, whole words, other
 *                      scripts, post filter, first rule wins, inactive rules ignored
 *   webhook (real app) handshake; missing / bad signature → 401; secret unset → 503;
 *                      switched off → 200 and nothing done; our own comment ignored;
 *                      the SAME webhook twice → ONE DM
 *   worker             expired token → failed with a plain reason (lead still made);
 *                      rate limit → retrying, then failed on the last attempt;
 *                      a retry that succeeds → sent once; older than 7 days → skipped
 *   lead               one lead per Instagram user; same keyword again = same source;
 *                      a second keyword = a second source on the SAME lead
 *   rule input         validation of what the panel sends
 */
import crypto from 'crypto';
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: InstagramAutoDmRule } = await import('../models/InstagramAutoDmRule.js');
const { default: InstagramCommentReply } = await import('../models/InstagramCommentReply.js');
const { default: Lead } = await import('../models/Lead.js');
const { normalizeText, matchedKeyword, pickRule } = await import('../services/instagram/keywordMatch.js');
const { processComment, extractComments, InstagramRetryLater } = await import('../services/instagram/autoDmService.js');
const { classifyGraphError } = await import('../services/instagram/instagramGraphClient.js');
const { cleanRuleInput } = await import('../services/instagram/autoDmAdminService.js');

const URL = '/api/v1/webhooks/instagram';
const SECRET = 'ig-test-secret';
const OUR_ID = '17840000000000001';
const ENV_KEYS = ['INSTAGRAM_AUTODM_ENABLED', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_VERIFY_TOKEN', 'INSTAGRAM_USER_ID', 'INSTAGRAM_ACCESS_TOKEN', 'REDIS_URL', 'QUEUE_REDIS_URL'];
const savedEnv = {};

const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const nowSec = () => Math.floor(Date.now() / 1000);

const commentEvent = ({ commentId = '18000000000000001', fromId = '9000001', username = 'car_fan', text = 'PRICE?', mediaId = '18100000000000001', time = nowSec() } = {}) => JSON.stringify({
  object: 'instagram',
  entry: [{
    id: OUR_ID,
    time,
    changes: [{ field: 'comments', value: { from: { id: fromId, username }, media: { id: mediaId, media_product_type: 'REELS' }, id: commentId, text } }],
  }],
});

const post = (raw, signature) => {
  const req = request(app).post(URL).set('Content-Type', 'application/json');
  if (signature) req.set('X-Hub-Signature-256', signature);
  return req.send(raw);
};

const okResponse = (body = { recipient_id: 'x', message_id: 'm_1' }) => ({ ok: true, status: 200, json: async () => body });
const errResponse = (status, error) => ({ ok: false, status, json: async () => ({ error }) });

const config = (over = {}) => ({
  enabled: true, appSecret: SECRET, verifyToken: 'v', igUserId: OUR_ID, accessToken: 'tok',
  graphHost: 'graph.instagram.com', graphVersion: 'v21.0', ...over,
});

const comment = (over = {}) => ({
  commentId: '18000000000000099', commenterId: '9000099', username: 'buyer_one', text: 'price please',
  mediaId: '18100000000000001', accountId: OUR_ID, commentedAt: new Date().toISOString(), ...over,
});

const makeRule = (over = {}) => InstagramAutoDmRule.create({
  name: 'Price', keywords: ['price'], normalizedKeywords: ['price'], matchMode: 'contains',
  mediaIds: [], message: 'Here is the price list', link: 'https://autobacsindia.com/offers', active: true, ...over,
});

/** Wait for the in-process worker (no Redis in tests) to settle the comment row. */
async function settled(commentId, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    const row = await InstagramCommentReply.findOne({ commentId }).lean();
    if (row && row.status !== 'sending' && (row.lead || row.leadError)) return row;
    await new Promise((r) => setTimeout(r, 25));
  }
  return InstagramCommentReply.findOne({ commentId }).lean();
}

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  await InstagramCommentReply.syncIndexes();
});
beforeEach(() => {
  process.env.INSTAGRAM_AUTODM_ENABLED = 'on';
  process.env.INSTAGRAM_APP_SECRET = SECRET;
  process.env.INSTAGRAM_VERIFY_TOKEN = 'verify-me-please';
  process.env.INSTAGRAM_USER_ID = OUR_ID;
  process.env.INSTAGRAM_ACCESS_TOKEN = 'test-token';
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([InstagramAutoDmRule.deleteMany({}), InstagramCommentReply.deleteMany({}), Lead.deleteMany({})]);
  jest.restoreAllMocks();
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

// ── Keyword matching ────────────────────────────────────────────────────────

describe('keyword matching', () => {
  const rule = (keywords, matchMode = 'contains', extra = {}) => ({ keywords, matchMode, active: true, mediaIds: [], ...extra });

  it('normalizes case, punctuation, emoji and spacing', () => {
    expect(normalizeText('  PRICE!!! 🔥🔥 ')).toBe('price');
    expect(normalizeText("What's   the PRICE?")).toBe('what s the price');
    expect(normalizeText('🔥🔥')).toBe('');
  });

  it('exact: the whole comment is the keyword', () => {
    expect(matchedKeyword('Price!', rule(['price'], 'exact'))).toBe('price');
    expect(matchedKeyword('price 🔥', rule(['price'], 'exact'))).toBe('price');
    expect(matchedKeyword('price please', rule(['price'], 'exact'))).toBeNull();
  });

  it('contains: whole words only, phrases work', () => {
    expect(matchedKeyword('what is the PRICE?', rule(['price']))).toBe('price');
    expect(matchedKeyword('priceless car', rule(['price']))).toBeNull();
    expect(matchedKeyword('send me the link pls', rule(['the link']))).toBe('the link');
    expect(matchedKeyword('link', rule(['the link']))).toBeNull();
  });

  it('returns the keyword as staff typed it, and works in other scripts', () => {
    expect(matchedKeyword('price', rule(['PRICE']))).toBe('PRICE');
    expect(matchedKeyword('വില?', rule(['വില']))).toBe('വില');
  });

  it('empty or emoji-only comments match nothing', () => {
    expect(matchedKeyword('', rule(['price']))).toBeNull();
    expect(matchedKeyword('🔥', rule(['price']))).toBeNull();
  });

  it('pickRule: post filter, inactive skipped, first match wins', () => {
    const onlyReelA = rule(['price'], 'contains', { name: 'A', mediaIds: ['111'] });
    const off = rule(['price'], 'contains', { name: 'off', active: false });
    const all = rule(['price', 'cost'], 'contains', { name: 'all' });
    const later = rule(['price'], 'contains', { name: 'later' });
    expect(pickRule([onlyReelA, off, all, later], { text: 'price', mediaId: '222' }).rule.name).toBe('all');
    expect(pickRule([onlyReelA, all], { text: 'price', mediaId: '111' }).rule.name).toBe('A');
    expect(pickRule([off], { text: 'price', mediaId: '111' })).toBeNull();
    expect(pickRule([all], { text: 'COST??', mediaId: '1' }).keyword).toBe('cost');
  });
});

describe('extractComments', () => {
  it('pulls comment events and ignores other fields and malformed entries', () => {
    const payload = JSON.parse(commentEvent());
    payload.entry[0].changes.push({ field: 'mentions', value: { id: 'x' } }, { field: 'comments', value: { text: 'no ids' } });
    const out = extractComments(payload);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ commentId: '18000000000000001', commenterId: '9000001', username: 'car_fan', accountId: OUR_ID });
    expect(extractComments({ object: 'page', entry: payload.entry })).toEqual([]);
  });
});

describe('classifyGraphError', () => {
  it('maps Meta codes to kinds', () => {
    expect(classifyGraphError(400, { error: { code: 190 } }).kind).toBe('token');
    expect(classifyGraphError(400, { error: { code: 10 } }).kind).toBe('permission');
    expect(classifyGraphError(400, { error: { code: 4 } })).toMatchObject({ kind: 'rate_limit', retryable: true });
    expect(classifyGraphError(429, null)).toMatchObject({ kind: 'rate_limit', retryable: true });
    expect(classifyGraphError(503, null)).toMatchObject({ kind: 'transient', retryable: true });
    expect(classifyGraphError(400, { error: { code: 100, message: 'comment deleted' } })).toMatchObject({ kind: 'rejected', retryable: false });
  });
});

// ── Webhook ─────────────────────────────────────────────────────────────────

describe('GET /webhooks/instagram (subscribe handshake)', () => {
  it('echoes the challenge for the right token', async () => {
    const res = await request(app).get(URL).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me-please', 'hub.challenge': '12345' });
    expect(res.status).toBe(200);
    expect(res.text).toBe('12345');
  });

  it('refuses a wrong or missing token', async () => {
    expect((await request(app).get(URL).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })).status).toBe(403);
    delete process.env.INSTAGRAM_VERIFY_TOKEN;
    expect((await request(app).get(URL).query({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' })).status).toBe(403);
  });
});

describe('POST /webhooks/instagram', () => {
  it('rejects a missing or wrong signature with 401 and sends nothing', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await makeRule();
    const raw = commentEvent();
    expect((await post(raw)).status).toBe(401);
    expect((await post(raw, sign(raw, 'other-secret'))).status).toBe(401);
    expect((await post(raw, 'sha256=deadbeef')).status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await InstagramCommentReply.countDocuments()).toBe(0);
  });

  it('answers 503 when the app secret is not set', async () => {
    delete process.env.INSTAGRAM_APP_SECRET;
    const raw = commentEvent();
    expect((await post(raw, sign(raw))).status).toBe(503);
  });

  it('switched off: a verified event is answered 200 and nothing happens', async () => {
    process.env.INSTAGRAM_AUTODM_ENABLED = 'off';
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await makeRule();
    const raw = commentEvent();
    const res = await post(raw, sign(raw));
    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe('disabled');
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a matching comment → one private reply to that comment, logged as sent, and a lead', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(okResponse());
    await makeRule();
    const raw = commentEvent();
    const res = await post(raw, sign(raw));
    expect(res.status).toBe(200);
    const row = await settled('18000000000000001');
    expect(row).toMatchObject({ status: 'sent', keyword: 'price', username: 'car_fan', attempts: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchSpy.mock.calls[0];
    expect(url).toBe(`https://graph.instagram.com/v21.0/${OUR_ID}/messages`);
    expect(opts.headers.Authorization).toBe('Bearer test-token');
    expect(JSON.parse(opts.body)).toEqual({
      recipient: { comment_id: '18000000000000001' },
      message: { text: 'Here is the price list\n\nhttps://autobacsindia.com/offers' },
    });
    const lead = await Lead.findById(row.lead).lean();
    expect(lead).toMatchObject({ identityKey: 'ig:9000001', name: '@car_fan', primarySource: 'instagram_comment', status: 'new', assignedRep: null });
  });

  it('the SAME webhook delivered twice → exactly one DM', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(okResponse());
    await makeRule();
    const raw = commentEvent();
    await Promise.all([post(raw, sign(raw)), post(raw, sign(raw))]);
    await settled('18000000000000001');
    await post(raw, sign(raw)); // a late retry from Meta
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await InstagramCommentReply.countDocuments()).toBe(1);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('our own account commenting is ignored', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(okResponse());
    await makeRule();
    const raw = commentEvent({ fromId: OUR_ID, username: 'autobacsindia', text: 'price is in your DMs' });
    const res = await post(raw, sign(raw));
    expect(res.status).toBe(200);
    expect(res.body.queued).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await InstagramCommentReply.countDocuments()).toBe(0);
  });

  it('a comment with no keyword stores nothing', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await makeRule();
    const raw = commentEvent({ text: 'nice car 🔥' });
    await post(raw, sign(raw));
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await InstagramCommentReply.countDocuments()).toBe(0);
  });
});

// ── Worker failure paths ────────────────────────────────────────────────────

describe('processComment failures', () => {
  it('expired token → failed with a plain reason, never thrown; the lead is still made', async () => {
    await makeRule();
    const fetchImpl = jest.fn().mockResolvedValue(errResponse(400, { code: 190, type: 'OAuthException', message: 'Error validating access token' }));
    const res = await processComment(comment(), { config: config(), fetchImpl });
    expect(res.status).toBe('failed');
    const row = await InstagramCommentReply.findOne({ commentId: comment().commentId }).lean();
    expect(row.status).toBe('failed');
    expect(row.errorCode).toBe('190');
    expect(row.reason).toMatch(/login expired/i);
    expect(row.lead).toBeTruthy();
    // A later delivery of the same comment does not try again.
    expect((await processComment(comment(), { config: config(), fetchImpl })).status).toBe('duplicate');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rate limited → retrying (throws to retry), then failed on the last attempt', async () => {
    await makeRule();
    const fetchImpl = jest.fn().mockResolvedValue(errResponse(400, { code: 4, message: 'Application request limit reached' }));
    await expect(processComment(comment(), { config: config(), fetchImpl })).rejects.toBeInstanceOf(InstagramRetryLater);
    let row = await InstagramCommentReply.findOne({ commentId: comment().commentId }).lean();
    expect(row.status).toBe('retrying');

    const last = await processComment(comment(), { config: config(), fetchImpl, finalAttempt: true });
    expect(last.status).toBe('failed');
    row = await InstagramCommentReply.findOne({ commentId: comment().commentId }).lean();
    expect(row).toMatchObject({ status: 'failed', attempts: 2 });
    expect(row.reason).toMatch(/slow down/i);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('a retry that succeeds sends exactly once', async () => {
    await makeRule();
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(errResponse(503, { code: 2, message: 'Service temporarily unavailable' }))
      .mockResolvedValueOnce(okResponse());
    await expect(processComment(comment(), { config: config(), fetchImpl })).rejects.toBeInstanceOf(InstagramRetryLater);
    expect((await processComment(comment(), { config: config(), fetchImpl })).status).toBe('sent');
    expect((await processComment(comment(), { config: config(), fetchImpl })).status).toBe('duplicate');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('a network error is retried, not fatal', async () => {
    await makeRule();
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(processComment(comment(), { config: config(), fetchImpl })).rejects.toBeInstanceOf(InstagramRetryLater);
  });

  it('a comment older than 7 days is skipped (no DM) but still a lead', async () => {
    await makeRule();
    const fetchImpl = jest.fn();
    const old = comment({ commentedAt: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString() });
    expect((await processComment(old, { config: config(), fetchImpl })).status).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
    const row = await InstagramCommentReply.findOne({ commentId: old.commentId }).lean();
    expect(row.status).toBe('skipped');
    expect(row.lead).toBeTruthy();
  });

  it('missing token on the server → failed, not thrown', async () => {
    await makeRule();
    const res = await processComment(comment(), { config: config({ accessToken: '' }), fetchImpl: jest.fn() });
    expect(res.status).toBe('failed');
  });

  it('does nothing while switched off, or for our own comment', async () => {
    await makeRule();
    const fetchImpl = jest.fn();
    expect((await processComment(comment(), { config: config({ enabled: false }), fetchImpl })).status).toBe('off');
    expect((await processComment(comment({ commenterId: OUR_ID }), { config: config(), fetchImpl })).status).toBe('own_comment');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ── Lead dedupe ─────────────────────────────────────────────────────────────

describe('leads', () => {
  it('one lead per Instagram user; same keyword = same source; new keyword = second source', async () => {
    const price = await makeRule();
    await makeRule({ name: 'Fitting', keywords: ['fitting'], normalizedKeywords: ['fitting'] });
    const fetchImpl = jest.fn().mockResolvedValue(okResponse());
    const opts = { config: config(), fetchImpl };

    await processComment(comment({ commentId: 'c1', text: 'price' }), opts);
    await processComment(comment({ commentId: 'c2', text: 'PRICE!!' }), opts);
    let leads = await Lead.find({}).lean();
    expect(leads).toHaveLength(1);
    expect(leads[0].sources).toHaveLength(1);
    expect(String(leads[0].sources[0].ref)).toBe(String(price._id));

    await processComment(comment({ commentId: 'c3', text: 'fitting?' }), opts);
    leads = await Lead.find({}).lean();
    expect(leads).toHaveLength(1);
    expect(leads[0].sources.map((s) => s.snapshot.keyword).sort()).toEqual(['fitting', 'price']);

    await processComment(comment({ commentId: 'c4', commenterId: '9000777', username: 'someone_else' }), opts);
    expect(await Lead.countDocuments()).toBe(2);
    expect(fetchImpl).toHaveBeenCalledTimes(4); // one DM per comment
  });
});

// ── Rule input ──────────────────────────────────────────────────────────────

describe('cleanRuleInput', () => {
  const base = { name: 'Price', keywords: 'Price, COST, price!', message: 'Hi', link: 'https://autobacsindia.com/x' };

  it('dedupes keywords by their matching form and stores both forms', () => {
    const out = cleanRuleInput(base);
    expect(out.keywords).toEqual(['Price', 'COST']);
    expect(out.normalizedKeywords).toEqual(['price', 'cost']);
    expect(out).toMatchObject({ matchMode: 'contains', mediaIds: [], active: true });
  });

  it('refuses bad input with a plain message', () => {
    expect(() => cleanRuleInput({ ...base, keywords: '🔥' })).toThrow(/no letters or numbers/);
    expect(() => cleanRuleInput({ ...base, keywords: '' })).toThrow(/at least one keyword/);
    expect(() => cleanRuleInput({ ...base, link: 'http://x.com' })).toThrow(/https/);
    expect(() => cleanRuleInput({ ...base, link: 'javascript:alert(1)' })).toThrow(/https/);
    expect(() => cleanRuleInput({ ...base, mediaIds: ['https://instagram.com/reel/abc'] })).toThrow(/post id/);
    expect(() => cleanRuleInput({ ...base, matchMode: 'regex' })).toThrow(/exact/);
    expect(() => cleanRuleInput({ ...base, message: '  ' })).toThrow(/message/);
  });

  it('partial edits only touch what was sent', () => {
    expect(cleanRuleInput({ active: false }, { partial: true })).toEqual({ active: false });
  });
});

describe('staff API', () => {
  it('needs a login', async () => {
    expect((await request(app).get('/api/v1/instagram-autodm/rules')).status).toBe(401);
  });
});
