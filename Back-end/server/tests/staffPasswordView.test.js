/**
 * No readable staff password is kept (owner, 2 Jan 2027; copies were kept before).
 *
 * What must hold:
 *   - making a login, a new password, an invite and a person's own change all store the
 *     one-way hash only, and remove a copy left from before
 *   - asking for a password answers "not saved" to everyone, so older screens and apps
 *     offer to set a new one
 *   - the clean-up script erases what is stored, changes no password, and counts first
 */

import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import StaffInvite from '../models/StaffInvite.js';
import emailHandler from '../services/emailHandler.js';
import { removePasswordCopies } from '../scripts/remove-staff-password-copies.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

const csrfFrom = (res) => {
  const xsrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return xsrf ? xsrf.split(';')[0].split('=')[1] : '';
};

/** A signed-in browser: cookie jar + CSRF token + verb helpers. */
async function signIn(email, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password });
  const csrf = csrfFrom(res);
  return {
    login: res,
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
  };
}

/** An anonymous browser with a CSRF token, for the public invite endpoints. */
async function anonymous() {
  const agent = request.agent(app);
  const csrf = csrfFrom(await agent.get(`${BASE}/csrf-token`));
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}

async function createUser({ name, email, role = 'customer', staff }) {
  return User.create({
    name, email, role, staff, phone: '9876543210',
    passwordHash: await bcrypt.hash(PASSWORD, 4),
  });
}



describe('Staff passwords are never readable', () => {
  let sendSpy;
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(() => {
    sendSpy = jest.spyOn(emailHandler, 'sendEmail').mockResolvedValue({ success: true });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await dbHandler.clearDatabase();
  });

  const TEMP = 'Temporary#2026';
  const create = (actor, body) => actor.post('/staff/accounts', { name: 'Sam Kumar', phone: '9876543210', password: TEMP, ...body });
  const idOf = async (username) => String((await User.findOne({ username }).lean())._id);
  const look = (actor, id) => actor.get(`/staff/members/${id}/password`);

  let admin;
  beforeEach(async () => {
    await createUser({ name: 'Owner', email: 'owner@example.com', role: 'admin' });
    admin = await signIn('owner@example.com');
  });

  const copyOf = async (id) => (await User.collection.findOne({ _id: (await User.findById(id))._id })).staffPasswordView;
  const plant = (id) => User.updateOne({ _id: id }, { $set: { staffPasswordView: 'enc:v1:left-over' } });
  const NEW = 'AdminChose#2026';

  it('a new login and a new password store no copy, and drop an old one', async () => {
    expect((await create(admin, { username: 'sam.sales', team: 'sales' })).status).toBe(201);
    const id = await idOf('sam.sales');
    expect(await copyOf(id)).toBeUndefined();
    await plant(id);
    expect((await admin.post(`/staff/members/${id}/password`, { password: NEW })).status).toBe(200);
    expect(await copyOf(id)).toBeUndefined();
    expect((await signIn('sam.sales', NEW)).login.status).toBe(200);
  });

  it('nor does accepting an invite, or changing your own password', async () => {
    await admin.post('/staff/invites', { name: 'Ravi', phone: '9876543210', email: 'ravi@gmail.com', team: 'sales' });
    const token = sendSpy.mock.calls.at(-1)[0].text.match(/staff-invite\?token=([a-f0-9]+)/)[1];
    expect((await (await anonymous()).post('/staff/invites/accept', { token, password: 'RaviChose#2026' })).status).toBe(200);
    const id = String((await User.findOne({ email: 'ravi@gmail.com' }).lean())._id);
    expect(await copyOf(id)).toBeUndefined();
    await plant(id);
    const ravi = await signIn('ravi@gmail.com', 'RaviChose#2026');
    expect((await ravi.post('/staff/password', { currentPassword: 'RaviChose#2026', newPassword: 'RaviNewer#2027' })).status).toBe(200);
    expect(await copyOf(id)).toBeUndefined();
  });

  it('asking for one gives "not saved", even to the admin and even where a copy is still stored', async () => {
    await create(admin, { username: 'sam.sales', team: 'sales' });
    const id = await idOf('sam.sales');
    await plant(id);
    const res = await look(admin, id);
    expect(res.body).toEqual({ success: true, password: null, reason: 'not_saved' });
    expect(res.headers['cache-control']).toBe('no-store');
    const list = await admin.get('/staff/team?team=sales');
    expect(list.body.members[0].canViewPassword).toBe(false);
    expect(JSON.stringify(list.body)).not.toContain('enc:v1');
    expect(JSON.stringify((await admin.get('/staff/logins')).body)).not.toMatch(/enc:v1|passwordHash|\$2[aby]\$/);
  });

  it('the clean-up counts first, then erases the copies and nothing else', async () => {
    await create(admin, { username: 'sam.sales', team: 'sales' });
    const id = await idOf('sam.sales');
    await plant(id);
    const before = await User.findById(id).lean();
    expect(await removePasswordCopies(User.collection)).toEqual({ found: 1, erased: 0 });
    expect(await copyOf(id)).toBe('enc:v1:left-over');
    expect(await removePasswordCopies(User.collection, { apply: true })).toEqual({ found: 1, erased: 1 });
    expect(await removePasswordCopies(User.collection, { apply: true })).toEqual({ found: 0, erased: 0 });
    expect(await copyOf(id)).toBeUndefined();
    expect(await User.findById(id).lean()).toEqual(before);
    expect((await signIn('sam.sales', TEMP)).login.status).toBe(200);
  });
});
