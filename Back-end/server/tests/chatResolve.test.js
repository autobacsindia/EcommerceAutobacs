/**
 * Resolve / reopen a WhatsApp or Instagram chat (owner, 2026-12-27): the chat's own
 * person, the GTM head and admin; off the lists and the waiting count; back by itself
 * when the customer writes; a double tap is one; a message that just came in wins.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import * as dbHandler from './db-handler.js';

jest.setTimeout(60000);
const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: wa } = await import('../repositories/whatsappConversationRepository.js');
const { default: ig } = await import('../repositories/instagramConversationRepository.js');
const live = await import('../services/rexa/liveChats.js');

const API = '/api/v1/staff';
const ENV = { ...process.env };
let hash;
let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `chr${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, phone: `95000000${String(n).padStart(2, '0')}`, passwordHash: hash, role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'SecurePass123!' });
  const token = res.headers['set-cookie'].find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
  const call = (method, path, body) => request(app)[method](`${API}/${path}`).set('Authorization', `Bearer ${token}`).send(body);
  return { user, get: (p) => call('get', p), post: (p, b = {}) => call('post', p, b) };
}
const exec = () => login('staff', { team: 'sales', subRole: 'executive' });
const head = () => login('staff', { team: 'sales', isHead: true });
const WHY = { reason: 'wrong_number' };

beforeAll(async () => { hash = await bcrypt.hash('SecurePass123!', 4); await dbHandler.connect(); });
beforeEach(() => {
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  Object.assign(process.env, { INSTAGRAM_AI_MODE: 'shadow', INSTAGRAM_ACCESS_TOKEN: 'ig-token-not-real', INSTAGRAM_USER_ID: '17840000000000001' });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('nothing may be sent'); });
});
afterEach(async () => { jest.restoreAllMocks(); live._resetLiveChats(); await dbHandler.clearDatabase(); });
afterAll(async () => { process.env = ENV; await dbHandler.closeDatabase(); });

describe.each([
  ['whatsapp', 'whatsapp-chats', wa, '+919833000001', '+919833000001'],
  ['instagram', 'instagram-chats', ig, 'ig:9000001', '9000001'],
])('%s', (tab, path, repo, id, param) => {
  const url = `${path}/${encodeURIComponent(param)}`;
  const says = (mid, at = new Date()) => repo.recordInbound(id, { waId: mid, text: 'Hello', at, awaitTeam: true });
  const owned = async (who) => { await says('m1', new Date(Date.now() - 60_000)); await repo.setOwner(id, who.user); };
  const listed = async (who, t = tab, view = 'all') => (await who.get(`sales-inbox?tab=${t}&view=${view}`).expect(200)).body.rows.map((r) => r.id);
  const doc = () => repo.model.findById(id).lean();

  it('leaves the lists and counts, shows under Resolved, keeps its messages, and comes back when they write', async () => {
    const a = await exec();
    await owned(a);
    expect(await listed(a)).toEqual([param]);
    const res = await a.post(`${url}/resolve`, { reason: 'other', note: 'Spam' }).expect(200);
    expect(res.body).toMatchObject({ outcome: 'resolved', chat: { resolved: { label: 'Other', note: 'Spam', by: a.user.name }, canResolve: true } });
    expect(res.body.chat.messages).toHaveLength(1);
    expect(await listed(a)).toEqual([]);
    expect(await listed(a, 'all')).toEqual([]);
    expect(await listed(a, 'resolved')).toEqual([param]);
    // Closed: nobody is waiting for us, though the customer wrote last.
    expect((await a.get('sales-inbox?tab=resolved').expect(200)).body.rows[0]).toMatchObject({ status: 'lost', waiting: false });
    expect(await listed(a, 'resolved', 'mine')).toEqual([param]);
    expect((await a.get('sales-inbox/counts').expect(200)).body.tabs[tab]).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();

    await says('m2');
    expect(await listed(a)).toEqual([param]);
    expect(await listed(a, 'resolved')).toEqual([]);
    const back = (await a.get(url).expect(200)).body.chat;
    expect(back.resolved).toBeNull();
    expect(back.resolutionLog).toMatchObject([{ type: 'resolve', by: a.user.name, label: 'Other', note: 'Spam' }]);
  });

  it('its own person, the head and admin only; nobody\'s chat: the head or admin', async () => {
    const [a, b, h] = [await exec(), await exec(), await head()];
    await says('m1');
    await a.post(`${url}/resolve`, WHY).expect(403);
    await repo.setOwner(id, a.user);
    await b.post(`${url}/resolve`, WHY).expect(403);
    await (await login('customer')).post(`${url}/resolve`, WHY).expect(403);
    await a.post(`${url}/resolve`, {}).expect(400);
    await h.post(`${url}/resolve`, WHY).expect(200);
    await b.post(`${url}/reopen`).expect(403);
    await a.post(`${url}/reopen`).expect(200);
    expect((await doc()).hiddenAt).toBeNull();
    await h.post(`${path}/${tab === 'whatsapp' ? '+919833999999' : '9999999'}/resolve`, WHY).expect(404);
  });

  it('a double tap is one', async () => {
    const a = await exec();
    await owned(a);
    const res = await Promise.all([1, 2].map(() => a.post(`${url}/resolve`, WHY)));
    expect(res.map((r) => r.body.outcome).sort()).toEqual(['already_resolved', 'resolved']);
    const again = await Promise.all([1, 2].map(() => a.post(`${url}/reopen`)));
    expect(again.map((r) => r.body.outcome).sort()).toEqual(['already_open', 'reopened']);
    expect((await doc()).resolutionLog.map((e) => e.type)).toEqual(['resolve', 'reopen']);
  });

  it('a message they had not seen yet stops it', async () => {
    const a = await exec();
    await owned(a);
    // What the screen is holding, exactly as the server sent it.
    const seen = (await a.get(url).expect(200)).body.chat.lastInboundAt;
    expect(seen).toBeTruthy();
    await says('m2');
    const res = await a.post(`${url}/resolve`, { ...WHY, lastInboundAt: seen }).expect(409);
    expect(res.body.outcome).toBe('changed');
    expect((await doc()).resolution).toBeNull();
    // …and in the moment between the read and the write.
    expect(await repo.resolve(id, { owner: a.user._id, lastInboundAt: new Date(seen), resolution: { at: new Date(), byName: '', reason: 'duplicate' } })).toBeNull();
  });

  it('hidden and resolved are separate lists; unhide also reopens', async () => {
    const h = await head();
    await says('m1');
    await h.post(`${url}/resolve`, WHY).expect(200);
    expect(await repo.list({ hidden: true, limit: 5 })).toEqual([]);
    await h.post(`${url}/unhide`).expect(200);
    expect((await doc()).resolution).toBeNull();
    await h.post(`${url}/hide`).expect(200);
    expect(await repo.list({ resolved: true, limit: 5 })).toEqual([]);
  });
});

it('a WhatsApp customer\'s open lead stays open, and the form says so', async () => {
  const h = await head();
  await wa.recordInbound('+919833000001', { waId: 'm1', text: 'Hi' });
  await Lead.create({ phone: '9833000001', identityKey: 'phone:9833000001', status: 'new', primarySource: 'whatsapp_chat', sources: [{ type: 'whatsapp_chat' }] });
  const info = await h.get('whatsapp-chats/%2B919833000001/resolve').expect(200);
  expect(info.body).toMatchObject({ otherOpenLeads: 1 });
  await h.post('whatsapp-chats/%2B919833000001/resolve', WHY).expect(200);
  expect((await Lead.findOne()).status).toBe('new');
});
