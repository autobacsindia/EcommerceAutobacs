/**
 * Vehicle makes stay one-per-brand.
 *
 * The make is free text in the admin form, and the live list drifted into
 * "Toyota" + "toyota" + "Toyota Hilux" (model "revo") + "toyota hilux"
 * (model "travo"): one brand, four buttons in "Pick your make". These pin
 *   1. the rule (utils/vehicleMakes.js),
 *   2. the add/edit routes applying it,
 *   3. the one-off rename script's decisions (scripts/fix-vehicle-makes.js).
 */

import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Vehicle from '../models/Vehicle.js';
import * as dbHandler from './db-handler.js';
import { makeKey, resolveMake } from '../utils/vehicleMakes.js';
import { RENAMES, planRename } from '../scripts/fix-vehicle-makes.js';

const BASE = '/api/v1';
const EXISTING = ['Toyota', 'Mercedes-Benz', 'Land Rover', 'Maruti'];

describe('resolveMake', () => {
  it('joins a different spelling of a brand to the existing one', () => {
    expect(resolveMake('toyota', EXISTING)).toEqual({ ok: true, make: 'Toyota' });
    expect(resolveMake('  TOYOTA ', EXISTING)).toEqual({ ok: true, make: 'Toyota' });
    expect(resolveMake('mercedes benz', EXISTING)).toEqual({ ok: true, make: 'Mercedes-Benz' });
    expect(resolveMake('MercedesBenz', EXISTING)).toEqual({ ok: true, make: 'Mercedes-Benz' });
  });

  it('rejects a brand with a model stuck on, and says where the model goes', () => {
    const r = resolveMake('Toyota Hilux', EXISTING);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Make should be just the brand. Put "Toyota" in Make and "Hilux" in Model.');
    expect(resolveMake('toyota hilux', EXISTING).ok).toBe(false);
    expect(resolveMake('Mercedes-Benz GLC', EXISTING).message).toContain('"GLC" in Model');
    expect(resolveMake('Land Rover Defender', EXISTING).message).toContain('"Land Rover" in Make and "Defender"');
  });

  it('accepts a genuinely new brand, tidied', () => {
    expect(resolveMake('  Tata   Motors ', EXISTING)).toEqual({ ok: true, make: 'Tata Motors' });
    expect(resolveMake('Toyotas', EXISTING)).toEqual({ ok: true, make: 'Toyotas' }); // not a word match
  });

  it('works with no makes yet and rejects an empty make', () => {
    expect(resolveMake('Jeep', [])).toEqual({ ok: true, make: 'Jeep' });
    expect(resolveMake('   ', EXISTING).ok).toBe(false);
    expect(resolveMake(undefined, EXISTING).ok).toBe(false);
  });

  it('makeKey ignores case, spaces and punctuation', () => {
    expect(makeKey('Mercedes-Benz')).toBe(makeKey('mercedes benz'));
    expect(makeKey('Land Rover')).not.toBe(makeKey('Rover'));
  });
});

describe('fix-vehicle-makes plan', () => {
  const change = RENAMES.find((c) => c.to[1] === 'Hilux Travo');

  it('lists the 8 approved renames, each to a single brand', () => {
    expect(RENAMES).toHaveLength(8);
    const brands = new Set(RENAMES.map((c) => c.to[0]));
    expect([...brands].sort()).toEqual(['Maruti', 'Mercedes-Benz', 'Toyota']);
    expect(new Set(RENAMES.map((c) => c.id)).size).toBe(8);
  });

  it('writes only a row that still has the old name', () => {
    expect(planRename(change, { make: 'toyota hilux', model: 'travo' }, null).action).toBe('write');
  });

  it('skips a row already renamed (safe to re-run)', () => {
    expect(planRename(change, { make: 'Toyota', model: 'Hilux Travo' }, null).action).toBe('skip');
  });

  it('refuses a row someone edited by hand, a missing row, and a name clash', () => {
    expect(planRename(change, { make: 'Toyota', model: 'Travo' }, null).action).toBe('refuse');
    expect(planRename(change, null, null).action).toBe('refuse');
    expect(planRename(change, { make: 'toyota hilux', model: 'travo' }, { _id: 'x' }).action).toBe('refuse');
  });
});

describe('POST/PUT /vehicles keep one make per brand', () => {
  let token;

  beforeAll(async () => { await dbHandler.connect(); });
  afterEach(async () => { await dbHandler.clearDatabase(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  beforeEach(async () => {
    const passwordHash = await bcrypt.hash('SecurePass123!', await bcrypt.genSalt(10));
    await User.create({ name: 'Makes Admin', email: 'makes@example.com', passwordHash, role: 'admin' });
    const login = await request(app).post(`${BASE}/auth/login`).send({ email: 'makes@example.com', password: 'SecurePass123!' });
    const cookie = (login.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
    token = cookie ? cookie.split(';')[0].slice('accessToken='.length) : login.body.accessToken;
    await Vehicle.create({ make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux' });
  });

  const post = (body) => request(app).post(`${BASE}/vehicles`).set('Authorization', `Bearer ${token}`).send(body);
  const put = (id, body) => request(app).put(`${BASE}/vehicles/${id}`).set('Authorization', `Bearer ${token}`).send(body);

  it('stores "toyota" under the existing "Toyota"', async () => {
    const res = await post({ make: 'toyota', model: 'Innova', slug: 'toyota-innova' });
    expect(res.status).toBe(201);
    expect(res.body.vehicle.make).toBe('Toyota');
    expect(await Vehicle.distinct('make')).toEqual(['Toyota']);
  });

  it('refuses "Toyota Hilux" as a make with a 400 and saves nothing', async () => {
    const res = await post({ make: 'Toyota Hilux', model: 'revo', slug: 'toyota-hilux-revo' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('"Toyota" in Make');
    expect(await Vehicle.countDocuments()).toBe(1);
  });

  it('applies the same rule when a make is edited', async () => {
    const fortuner = await Vehicle.create({ make: 'Tata', model: 'Fortuner', slug: 'tata-fortuner' });
    const bad = await put(fortuner._id, { make: 'Toyota Fortuner' });
    expect(bad.status).toBe(400);
    expect((await Vehicle.findById(fortuner._id)).make).toBe('Tata');

    const good = await put(fortuner._id, { make: 'TOYOTA' });
    expect(good.status).toBe(200);
    expect((await Vehicle.findById(fortuner._id)).make).toBe('Toyota');
  });

  it('never blocks an edit that leaves the make as it is', async () => {
    const legacy = await Vehicle.create({ make: 'Toyota Innova', model: 'Type 3', slug: 'toyota-innova-type-3' });
    const res = await put(legacy._id, { make: 'Toyota Innova', model: 'Type 3 (2016+)' });
    expect(res.status).toBe(200);
    expect((await Vehicle.findById(legacy._id)).model).toBe('Type 3 (2016+)');
  });
});
