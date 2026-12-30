/**
 * "Was this helpful?" (routes/helpful.js).
 *
 *   • one browser = one vote per item, however often or however fast it is sent;
 *   • changing your mind moves the vote, it does not add one;
 *   • one comment per vote, with emails and phone numbers taken out;
 *   • unknown items, odd types and long comments are refused and store nothing;
 *   • a failed save can be tried again; nothing that names a person is stored;
 *   • only GTM and admins read the results, one bounded cursor page at a time.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: HelpfulVote } = await import('../models/HelpfulVote.js');
const { default: HelpfulTally } = await import('../models/HelpfulTally.js');
const { default: HelpfulComment } = await import('../models/HelpfulComment.js');
const { default: repo } = await import('../repositories/helpfulFeedbackRepository.js');

const URL = '/api/v1/helpful';
const VOTER = '3f2b8c1e-7d64-4a7b-9b1e-0c5d2f6a8e91';
let csrfPair, csrfToken;

beforeAll(async () => {
  await dbHandler.connect();
  const res = await request(app).get('/api/v1/csrf-token');
  csrfPair = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN=')).split(';')[0];
  csrfToken = decodeURIComponent(csrfPair.split('=')[1]);
});
afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const vote = (over = {}) => request(app).post(URL).set('Cookie', csrfPair).set('x-xsrf-token', csrfToken)
  .send({ item: 'return-item', helpful: true, voter: VOTER, ...over });
const tally = async (item = 'return-item') => {
  const t = await HelpfulTally.findById(item).lean();
  return t && { yes: t.yes, no: t.no };
};

let n = 0;
async function login(role = 'customer', staff) {
  n += 1;
  const email = `helpful${n}@autobacs.test`;
  const password = 'SecurePass123!';
  await User.create({
    name: `Person ${n}`, email, phone: `90000004${String(n).padStart(2, '0')}`,
    passwordHash: await bcrypt.hash(password, 4), role, ...(staff ? { staff } : {}),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
}
const read = (path, token) => {
  const r = request(app).get(`${URL}${path}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('voting', () => {
  it('counts a first vote', async () => {
    const res = await vote();
    expect(res.status).toBe(200);
    expect(await tally()).toEqual({ yes: 1, no: 0 });
  });

  it('counts the same answer sent three times once', async () => {
    for (let i = 0; i < 3; i += 1) expect((await vote()).status).toBe(200);
    expect(await tally()).toEqual({ yes: 1, no: 0 });
    expect(await HelpfulVote.countDocuments()).toBe(1);
  });

  it('counts ten taps at the same moment once', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => vote()));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(await tally()).toEqual({ yes: 1, no: 0 });
  });

  it('moves the vote when the customer changes their mind', async () => {
    await vote({ helpful: true });
    await vote({ helpful: false });
    expect(await tally()).toEqual({ yes: 0, no: 1 });
  });

  it('counts other browsers and other questions separately', async () => {
    await vote();
    await vote({ voter: 'another-browser-0001', helpful: false });
    await vote({ item: 'chat-rexa' });
    expect(await tally()).toEqual({ yes: 1, no: 1 });
    expect(await tally('chat-rexa')).toEqual({ yes: 1, no: 0 });
  });

  it.each([
    ['an unknown question', { item: 'made-up' }],
    ['a list instead of a question', { item: ['return-item'] }],
    ['a query object', { item: { $ne: null } }],
    ['text instead of yes/no', { helpful: 'true' }],
    ['no answer', { helpful: undefined }],
    ['no browser id', { voter: undefined }],
    ['a short browser id', { voter: 'abc' }],
    ['a comment that is not text', { comment: { $gt: '' } }],
    ['a comment that is too long', { comment: 'x'.repeat(501) }],
  ])('refuses %s and stores nothing', async (_name, over) => {
    const res = await vote(over);
    expect(res.status).toBe(400);
    expect(await HelpfulVote.countDocuments()).toBe(0);
    expect(await HelpfulTally.countDocuments()).toBe(0);
    expect(await HelpfulComment.countDocuments()).toBe(0);
  });
});

describe('comments', () => {
  it('can follow the vote, and only one is kept', async () => {
    await vote({ helpful: false });
    await vote({ helpful: false, comment: 'Where do I send the video?' });
    await vote({ helpful: false, comment: 'Again' });
    const saved = await HelpfulComment.find().lean();
    expect(saved.map((c) => c.comment)).toEqual(['Where do I send the video?']);
    expect(await tally()).toEqual({ yes: 0, no: 1 });
  });

  it('keeps one comment from two sent at the same moment', async () => {
    await vote({ helpful: false });
    await Promise.all([vote({ helpful: false, comment: 'one' }), vote({ helpful: false, comment: 'one' })]);
    expect(await HelpfulComment.countDocuments()).toBe(1);
  });

  it('takes out emails, phone numbers and tags', async () => {
    await vote({ comment: '<script>alert(1)</script><b>Call me</b> 9876543210 or a.buyer@example.com' });
    const { comment } = await HelpfulComment.findOne().lean();
    expect(comment).toContain('Call me');
    expect(comment).not.toMatch(/9876543210|example\.com|<b>|<script/);
  });

  it('ignores a comment of only spaces', async () => {
    await vote({ comment: '    ' });
    expect(await HelpfulComment.countDocuments()).toBe(0);
  });

  it('a comment that failed to save can be sent again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(repo, 'createComment').mockRejectedValueOnce(new Error('down'));
    expect((await vote({ comment: 'Too long' })).status).toBe(500);
    expect((await vote({ comment: 'Too long' })).status).toBe(200);
    expect(await HelpfulComment.countDocuments()).toBe(1);
    expect(await tally()).toEqual({ yes: 1, no: 0 });
  });
});

it('stores nothing that names the visitor', async () => {
  await vote({ comment: 'Clear, thanks' });
  const stored = JSON.stringify([await HelpfulVote.find().lean(), await HelpfulComment.find().lean()]);
  expect(stored).not.toContain(VOTER);
  expect(Object.keys((await HelpfulComment.findOne().lean())).sort()).toEqual(['__v', '_id', 'comment', 'createdAt', 'helpful', 'item']);
});

describe('reading the results', () => {
  it.each(['/summary', '/comments'])('%s: guests 401, customers and other teams 403', async (path) => {
    expect((await read(path)).status).toBe(401);
    expect((await read(path, await login())).status).toBe(403);
    expect((await read(path, await login('staff', { team: 'accounts', active: true }))).status).toBe(403);
  });

  it('GTM and admins see the totals, most "No" first', async () => {
    await vote({ item: 'fitment' });
    await vote({ item: 'return-item', helpful: false });
    for (const token of [await login('admin'), await login('staff', { team: 'sales', active: true })]) {
      const res = await read('/summary', token);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toMatch(/no-store/);
      expect(res.body.data).toEqual([{ item: 'return-item', yes: 0, no: 1 }, { item: 'fitment', yes: 1, no: 0 }]);
    }
  });

  it('pages through comments newest first, with none repeated or missed', async () => {
    for (let i = 0; i < 45; i += 1) await HelpfulComment.create({ item: 'fitment', helpful: false, comment: `c${i}` });
    const token = await login('admin');
    const seen = [];
    let cursor = '';
    const sizes = [];
    do {
      const res = await read(`/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, token);
      expect(res.status).toBe(200);
      sizes.push(res.body.data.length);
      seen.push(...res.body.data.map((c) => c.comment));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(sizes).toEqual([20, 20, 5]);
    expect(seen).toEqual(Array.from({ length: 45 }, (_, i) => `c${44 - i}`));
  });
});
