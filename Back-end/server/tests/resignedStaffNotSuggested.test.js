/**
 * Someone whose recorded last day has passed is no longer suggested anywhere
 * staff are picked (@mentions, DMs, task assignees), even though recording a
 * resignation never removes their staff access by itself.
 *
 * Still suggested: someone serving notice (last day today or later), someone
 * whose resignation was cancelled. Still listed on the team screen, because
 * that is where their access is removed.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import StaffDeparture from '../models/StaffDeparture.js';
import userRepository from '../repositories/userRepository.js';
import { formatIsoDateIST } from '../utils/datetime.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';
const DAY = 86400000;
const day = (offset) => formatIsoDateIST(new Date(Date.now() + offset * DAY));

async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { get: (url) => agent.get(`${BASE}${url}`) };
}

const createUser = async ({ name, email, role = 'staff', team = 'sales' }) => User.create({
  name, email, role, staff: role === 'staff' ? { team, isHead: false, active: true } : undefined,
  phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4),
});

const names = (res) => (res.body.people || res.body.members).map((p) => p.name);

describe('Resigned staff are not suggested', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let admin, adminUser, akash, asha;
  const resign = (user, lastDay, extra = {}) => StaffDeparture.create({
    user: user._id, userName: user.name, team: 'sales', lastDay, resignedOn: day(-40), createdBy: adminUser._id, ...extra,
  });

  beforeEach(async () => {
    adminUser = await createUser({ name: 'Owner', email: 'owner@example.com', role: 'admin' });
    akash = await createUser({ name: 'Akash CT', email: 'akash@example.com' });
    asha = await createUser({ name: 'Asha', email: 'asha@example.com' });
    admin = await signIn('owner@example.com');
  });

  it('drops them from the @mention list and the task assignee picker once the last day has passed', async () => {
    await resign(akash, day(-1));

    const people = await admin.get('/chat/people');
    expect(people.status).toBe(200);
    expect(names(people)).toEqual(expect.arrayContaining(['Asha', 'Owner']));
    expect(names(people)).not.toContain('Akash CT');

    const assignees = await admin.get('/staff/tasks/assignees');
    expect(assignees.status).toBe(200);
    expect(names(assignees)).toContain('Asha');
    expect(names(assignees)).not.toContain('Akash CT');
  });

  it('cannot be mentioned or assigned by id either', async () => {
    await resign(akash, day(-1));
    const found = await userRepository.findChatUsersByIds([akash._id, asha._id]);
    expect(found.map((u) => u.name)).toEqual(['Asha']);
    expect((await userRepository.findActiveStaff('sales')).map((u) => u.name)).toEqual(['Asha']);
  });

  // A typed search once replaced the whole filter, so it searched customers too and brought the leaver back.
  it('a typed login search finds neither them nor a customer with a matching name', async () => {
    await resign(akash, day(-1));
    await User.create({ name: 'Akash Customer', email: 'akash.customer@example.com', role: 'customer', phone: '9876543211', passwordHash: 'x' });
    await createUser({ name: 'Akhil', email: 'akhil@example.com' });
    expect((await userRepository.searchStaffLogins('ak', 20)).map((u) => u.name)).toEqual(['Akhil']);
    expect((await userRepository.searchStaffLogins('', 20)).map((u) => u.name)).toEqual(['Akhil', 'Asha', 'Owner']);
  });

  it('keeps suggesting someone who is still serving notice, including on their last day', async () => {
    await resign(akash, day(0));
    await resign(asha, day(14));
    expect(names(await admin.get('/chat/people'))).toEqual(expect.arrayContaining(['Akash CT', 'Asha']));
  });

  it('keeps suggesting someone whose resignation was cancelled', async () => {
    const d = await resign(akash, day(-1));
    await StaffDeparture.updateOne({ _id: d._id }, { $set: { status: 'cancelled' }, $unset: { active: 1 } });
    expect(names(await admin.get('/chat/people'))).toContain('Akash CT');
  });

  it('still lists them on the team screen, where their access is removed', async () => {
    await resign(akash, day(-1));
    const team = await admin.get('/staff/team?team=sales');
    expect(team.status).toBe(200);
    expect(names(team)).toEqual(expect.arrayContaining(['Akash CT', 'Asha']));
  });
});
