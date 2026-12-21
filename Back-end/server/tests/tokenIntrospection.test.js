/**
 * The admin "is this token still good?" check must agree with protect(): a token
 * ended by "log out everywhere", a password change or removal is NOT active.
 */
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import { introspectToken } from '../services/tokenIntrospection.js';
import { signToken } from '../utils/jwtSecretManager.js';

let user;
const tokenFor = (extra = {}) => signToken({ id: String(user._id), role: user.role, sessionVersion: 0, ...extra }, { expiresIn: '15m' });

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(async () => { user = await User.create({ name: 'Ravi', email: 'ravi@example.test', phone: '9876543210', passwordHash: 'x' }); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

it('a live session is active', async () => {
  expect(await introspectToken(tokenFor())).toMatchObject({ active: true, validation_details: { not_revoked: true } });
});

it('a session ended everywhere is not', async () => {
  await User.updateOne({ _id: user._id }, { $inc: { sessionVersion: 1 } });
  expect(await introspectToken(tokenFor())).toMatchObject({ active: false, validation_details: { not_revoked: false } });
});

it('a token from before a security event is not', async () => {
  await User.updateOne({ _id: user._id }, { $set: { tokenInvalidBefore: new Date(Date.now() + 60_000) } });
  expect((await introspectToken(tokenFor())).active).toBe(false);
});
