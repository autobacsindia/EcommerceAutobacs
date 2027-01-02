/**
 * HR and Admin control of every login (services/staffLoginAdmin.js, staffAuthority.js).
 *
 * What must hold, for each role:
 *   - employee and team head: refused everywhere but what a head already had
 *   - HR: every login except an Admin's; never makes an Admin; never their own access
 *   - admin: everything, except their own access and taking away the last Admin
 *   - less access ends every session at once; nothing is deleted
 *   - each change is one line in the HR history, never with a password in it
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import StaffDeparture from '../models/StaffDeparture.js';
import EmployeeProfile from '../models/hr/EmployeeProfile.js';
import HrAuditLog from '../models/hr/HrAuditLog.js';
import emailHandler from '../services/emailHandler.js';
import { endLeaversAccess } from '../services/staffLeaverAccess.js';
import { makeAdmin, removeAdmin, pauseLogin } from '../services/staffLoginAdmin.js';

jest.setTimeout(120000);
const BASE = '/api/v1';
const PW = 'SecurePass123!';
const NEW = 'BrandNew#2027x';
let n = 0;

async function signIn(login, password = PW) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email: login, password });
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    status: res.status,
    body: res.body,
    get: (u) => agent.get(`${BASE}${u}`),
    post: (u, b = {}) => agent.post(`${BASE}${u}`).set('X-XSRF-TOKEN', csrf).send(b),
    put: (u, b = {}) => agent.put(`${BASE}${u}`).set('X-XSRF-TOKEN', csrf).send(b),
    del: (u) => agent.delete(`${BASE}${u}`).set('X-XSRF-TOKEN', csrf),
  };
}
const make = async (username, { role = 'staff', team, isHead = false, company = true } = {}) => {
  n += 1;
  const user = await User.create({
    name: username, role, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
    email: company ? `${username}@staff.autobacs.invalid` : `${username}${n}@autobacs.test`,
    ...(company ? { username, companyAccount: true } : {}),
    ...(team ? { staff: { team, isHead, active: true, addedAt: new Date('2026-01-01') } } : {}),
  });
  return { id: String(user._id), login: company ? username : user.email, user };
};
const profile = (user, x = {}) => EmployeeProfile.create({
  user, name: 'Made Up', employeeCode: `T${(n += 1)}`, status: 'active', joinDate: '2026-01-01', createdBy: user || new mongoose.Types.ObjectId(), ...x,
});

describe('Login control', () => {
  let boss; let boss2; let hr; let head; let member; let other;
  let asBoss; let asHr; let asHead; let asMember;

  beforeAll(async () => { await dbHandler.connect(); await Promise.all([User.init(), EmployeeProfile.init(), HrAuditLog.init()]); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    cronService?.shutdown?.(); adaptiveThrottlingService?.shutdown?.();
  });
  beforeEach(async () => {
    jest.spyOn(emailHandler, 'sendEmail').mockResolvedValue({ success: true });
    boss = await make('boss', { role: 'admin', company: false });
    boss2 = await make('boss.two', { role: 'admin' });
    hr = await make('hema.hr', { team: 'hr', isHead: true });
    head = await make('hari.head', { team: 'operations', isHead: true });
    member = await make('mini.ops', { team: 'operations' });
    other = await make('sam.sales', { team: 'sales' });
    [asBoss, asHr, asHead, asMember] = await Promise.all([boss, hr, head, member].map((p) => signIn(p.login)));
  });
  afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });

  it('becoming an Admin ends the need to clock in from today, with the role; leaving it brings it back', async () => {
    const p = await profile(other.id);
    expect((await asBoss.post(`/staff/members/${other.id}/make-admin`)).status).toBe(200);
    const free = (await EmployeeProfile.findById(p._id).lean()).noClock;
    expect(free).toHaveLength(1);
    expect(free[0].to).toBeNull();
    expect((await asBoss.post(`/staff/members/${other.id}/remove-admin`, { team: 'sales' })).status).toBe(200);
    expect((await EmployeeProfile.findById(p._id).lean()).noClock[0].to).toBe(free[0].from);
  });

  it('access is not given back while the employee record is still closed', async () => {
    const p = await profile(other.id, { status: 'exited', exitDate: '2026-12-01' });
    await asHr.post(`/staff/members/${other.id}/deactivate`);
    const again = () => asHr.post(`/staff/members/${other.id}/restore`, { team: 'sales', subRole: 'support', password: NEW });
    expect((await again()).status).toBe(409);
    await EmployeeProfile.updateOne({ _id: p._id }, { $set: { status: 'active', exitDate: null } });
    expect((await again()).status).toBe(200);
  });

  const history = (action) => HrAuditLog.find({ action }).lean();
  const ACTIONS = ['pause', 'resume', 'sign-out', 'make-admin', 'restore', 'remove-admin'];
  const act = (who, id, path, body = { team: 'operations' }) => who.post(`/staff/members/${id}/${path}`, body);

  it('an employee and a team head are refused every company-wide action, and the full list', async () => {
    for (const who of [asMember, asHead]) {
      expect((await who.get('/staff/logins')).status).toBe(403);
      for (const path of ACTIONS) expect((await act(who, other.id, path)).status).toBe(403);
      expect((await who.put(`/staff/members/${other.id}`, { name: 'Changed' })).status).toBe(403);
      expect((await who.post(`/staff/members/${other.id}/password`, { password: NEW })).status).toBe(403);
      expect((await who.post(`/staff/members/${other.id}/deactivate`)).status).toBe(403);
    }
    expect(await HrAuditLog.countDocuments({ entity: 'User' })).toBe(0);
    expect((await signIn(other.login)).status).toBe(200);
  });

  it('a head keeps their own team: a new password and removal, but not another head', async () => {
    expect((await asHead.post(`/staff/members/${member.id}/password`, { password: NEW })).status).toBe(200);
    const second = await make('hina.head', { team: 'operations', isHead: true });
    expect((await asHead.post(`/staff/members/${second.id}/password`, { password: NEW })).status).toBe(403);
    expect((await asHead.post(`/staff/members/${second.id}/deactivate`)).status).toBe(403);
    expect((await asHead.post(`/staff/members/${member.id}/deactivate`)).status).toBe(200);
  });

  it('HR manages any team: makes a head, edits, sets a password, pauses, removes, gives back', async () => {
    const made = await asHr.post('/staff/accounts', { name: 'New Head', username: 'nora.acc', phone: '9876543211', password: PW, team: 'accounts', isHead: true });
    expect(made.status).toBe(201);
    expect(made.body.member).toMatchObject({ team: 'accounts', isHead: true });
    expect((await asHr.get('/staff/team?team=accounts')).body.canManage).toBe(true);

    expect((await asHr.put(`/staff/members/${other.id}`, { team: 'procurement', username: 'sam.proc' })).status).toBe(200);
    expect((await asHr.post(`/staff/members/${other.id}/password`, { password: NEW })).status).toBe(200);
    expect((await signIn('sam.proc', NEW)).status).toBe(200);
    expect((await asHr.post(`/staff/members/${other.id}/deactivate`, { reason: 'Left' })).status).toBe(200);
    expect((await signIn('sam.proc', NEW)).status).toBe(401);

    const gone = (await asHr.get('/staff/logins?state=removed')).body.logins;
    expect(gone).toEqual([expect.objectContaining({ id: other.id, status: 'removed', canManage: true })]);
    // The old password must not come back with them.
    expect((await act(asHr, other.id, 'restore', { team: 'sales' })).status).toBe(400);
    const back = await act(asHr, other.id, 'restore', { team: 'sales', subRole: 'support', password: PW });
    expect(back.body.login).toMatchObject({ status: 'active', team: 'sales', subRole: 'support' });
    expect((await signIn('sam.proc', NEW)).status).toBe(401);
    expect((await signIn('sam.proc', PW)).status).toBe(200);
  });

  it('HR cannot touch an Admin login in any way, and cannot make one', async () => {
    for (const path of ['pause', 'resume', 'sign-out', 'remove-admin', 'restore']) expect((await act(asHr, boss2.id, path)).status).toBe(403);
    expect((await asHr.post(`/staff/members/${boss2.id}/password`, { password: NEW })).status).toBe(403);
    expect((await asHr.put(`/staff/members/${boss2.id}`, { name: 'Changed', username: 'mine' })).status).toBe(403);
    expect((await asHr.post(`/staff/members/${boss2.id}/deactivate`)).status).not.toBe(200);
    expect((await act(asHr, other.id, 'make-admin')).status).toBe(403);
    expect((await asHr.put(`/users/${other.id}`, { role: 'admin' })).status).toBe(403);
    expect(await User.findById(boss2.id).lean()).toMatchObject({ name: 'boss.two', username: 'boss.two', role: 'admin' });
    expect((await signIn(boss2.login)).status).toBe(200);
  });

  it('nobody changes their own role or access', async () => {
    expect((await asHr.put(`/staff/members/${hr.id}`, { team: 'accounts' })).status).toBe(403);
    for (const [who, id] of [[asHr, hr.id], [asBoss, boss.id]]) {
      for (const path of ['pause', 'sign-out']) expect((await act(who, id, path)).status).toBe(400);
    }
    expect((await act(asBoss, boss.id, 'remove-admin')).status).toBe(400);
    expect((await asHr.put(`/staff/members/${hr.id}`, { phone: '9876500000' })).status).toBe(200); // own number is fine
  });

  it('paused: signed out at once, refused with a reason, still on the team; then back with the same password', async () => {
    expect((await act(asHr, member.id, 'pause', { reason: 'Long leave' })).body.login.status).toBe('paused');
    expect((await asMember.get('/staff/me')).status).toBe(401);
    const tried = await signIn(member.login);
    expect(tried.status).toBe(403);
    expect(tried.body.code).toBe('LOGIN_PAUSED');
    expect((await signIn(member.login, 'WrongPass#1234')).status).toBe(401); // a stranger learns nothing
    expect((await asHead.get('/staff/team')).body.members.map((m) => m.id)).toContain(member.id);
    expect((await act(asHr, member.id, 'resume')).body.login.status).toBe('active');
    expect((await signIn(member.login)).status).toBe(200);
  });

  it('sign out everywhere ends sessions and nothing else', async () => {
    expect((await act(asBoss, member.id, 'sign-out')).status).toBe(200);
    expect((await asMember.get('/staff/me')).status).toBe(401);
    expect((await signIn(member.login)).status).toBe(200);
  });

  it('an admin makes an Admin and takes it back; the company login works in both roles', async () => {
    expect((await act(asBoss, member.id, 'make-admin')).body.login).toMatchObject({ role: 'admin', status: 'active' });
    expect((await asMember.get('/staff/me')).status).toBe(401);
    const asNew = await signIn(member.login);
    expect(asNew.body.user.role).toBe('admin');
    expect((await asNew.get('/staff/logins')).status).toBe(200);
    expect((await asHead.get('/staff/team')).body.members.map((m) => m.id)).not.toContain(member.id);

    expect((await act(asBoss, member.id, 'remove-admin', { team: 'accounts' })).body.login).toMatchObject({ role: 'staff', team: 'accounts' });
    expect((await asNew.get('/staff/logins')).status).toBe(401);
    expect((await (await signIn(member.login)).get('/staff/logins')).status).toBe(403);
  });

  it('the last Admin stays, even when two admins remove each other at the same moment', async () => {
    const [a, b] = [boss.user, boss2.user];
    const both = await Promise.allSettled([
      removeAdmin(a, boss2.id, { team: 'operations' }), removeAdmin(b, boss.id, { team: 'operations' }),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    // A paused Admin cannot be the one who is left.
    const left = await User.findOne({ role: 'admin' });
    const third = await make('boss.three', { role: 'admin' });
    await pauseLogin(left, third.id);
    await expect(removeAdmin(third.user, String(left._id), { team: 'operations' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(pauseLogin(third.user, String(left._id))).rejects.toMatchObject({ statusCode: 409 });
    expect((await User.findById(left._id).lean()).loginPausedAt).toBeUndefined();
    expect(await history('login.admin_removed')).toHaveLength(1); // a refused change leaves no line
  });

  it('every change is in the history with who and why, and no password anywhere', async () => {
    const p = await profile(member.id);
    await act(asHr, member.id, 'pause', { reason: 'Lost phone' });
    await act(asHr, member.id, 'resume');
    await asHr.post(`/staff/members/${member.id}/password`, { password: NEW });
    await asHr.put(`/staff/members/${member.id}`, { team: 'accounts' });
    const rows = await HrAuditLog.find({ subject: p._id }).sort({ _id: 1 }).lean();
    expect(rows.map((r) => r.action)).toEqual(['login.paused', 'login.resumed', 'login.password_reset', 'login.edited']);
    expect(rows[0]).toMatchObject({ actorName: 'hema.hr', actorRole: 'hr', reason: 'Lost phone' });
    expect(rows[3].changes).toEqual([expect.objectContaining({ field: 'team', from: 'operations', to: 'accounts' })]);
    const text = JSON.stringify(rows);
    for (const secret of [NEW, PW, '$2']) expect(text).not.toContain(secret);
    const shown = (await asHr.get(`/hr/history?employee=${p._id}`)).body.items.map((i) => i.text);
    expect(shown).toEqual(['Login changed', 'New password set', 'Login switched on again', 'Login paused']);
  });

  it('a login made from an employee profile is linked in the same step, or not made at all', async () => {
    const p = await profile(undefined, { name: 'Nila Joins', phone: '9876543219', team: 'procurement' });
    const url = `/hr/employees/${p._id}/login`;
    const body = { username: 'nila.proc', password: PW, rev: p.rev };
    expect((await asMember.post(url, body)).status).toBe(403);
    expect((await asHr.post(url, { ...body, rev: p.rev + 5 })).status).toBe(409);
    expect(await User.exists({ username: 'nila.proc' })).toBeNull();
    const res = await asHr.post(url, body);
    expect(res.status).toBe(201);
    expect(res.body.login).toMatchObject({ username: 'nila.proc', team: 'procurement', active: true });
    expect(JSON.stringify(res.body)).not.toContain(PW);
    expect((await (await signIn('nila.proc')).get('/hr/me')).status).toBe(200);
    expect((await asHr.post(url, { ...body, username: 'nila.two', rev: p.rev + 1 })).status).toBe(409);
  });

  it('the customer screen can no longer change a role or delete anyone who is or was staff', async () => {
    const shopper = await make('shopper', { role: 'customer', company: false });
    expect((await asBoss.put(`/users/${shopper.id}`, { role: 'admin' })).status).toBe(409);
    expect((await asBoss.put(`/users/${member.id}`, { email: 'taken@autobacs.test' })).status).toBe(409);
    await asBoss.post(`/staff/members/${other.id}/deactivate`);
    for (const id of [boss2.id, member.id, other.id]) expect((await asBoss.del(`/users/${id}`)).status).toBe(409);
    expect((await asBoss.del(`/users/${shopper.id}`)).status).toBe(200); // ordinary accounts are unchanged
    // A plain customer is not a staff login, so nothing here reaches them.
    const buyer = await make('buyer', { role: 'customer', company: false });
    for (const path of ACTIONS) expect((await act(asBoss, buyer.id, path)).status).toBe(404);
    await expect(makeAdmin(boss.user, buyer.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('access is not given back while a resignation would take it away again tomorrow', async () => {
    await StaffDeparture.collection.insertOne({ user: other.user._id, active: true, status: 'open', lastDay: '2099-01-31', createdAt: new Date() });
    await asBoss.post(`/staff/members/${other.id}/deactivate`);
    const res = await act(asBoss, other.id, 'restore', { team: 'sales', password: NEW });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/resignation/i);
  });

  it('access ended by itself after the last day is in the history too', async () => {
    await profile(other.id, { status: 'notice', exitDate: '2027-01-01' });
    expect(await endLeaversAccess({ today: '2027-01-02' })).toEqual({ removed: 1, failed: 0 });
    expect((await history('login.removed'))[0]).toMatchObject({ actorName: 'system', reason: 'Last day was 2027-01-01' });
  });
});
