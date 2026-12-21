/**
 * Social sign-in may only open an EXISTING account when the provider proves the
 * person owns the email (audit 2026-12-21).
 *
 * Before: Google with `email_verified: false` and any Facebook email logged
 * straight into the matching account — staff and admin included — and a company
 * account whose access was removed could still get in this way.
 */
import { jest } from '@jest/globals';
import * as dbHandler from './db-handler.js';

const { findOrCreateSocialUser, SocialLoginRefused } = await import('../routes/auth.js');
const { default: User } = await import('../models/User.js');

jest.setTimeout(120000);

beforeAll(async () => { await dbHandler.connect(); }, 120000);
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

const PASSWORD_HASH = '$2a$10$abcdefghijklmnopqrstuuJ1Q8m2b8mB0sQe8Yy8C9Xh6p8r3s1kW'; // not a real password

async function makeUser(extra) {
  return User.create({ name: 'Existing', passwordHash: PASSWORD_HASH, isVerified: true, ...extra });
}

async function refusal(promise) {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(SocialLoginRefused);
    return err.code;
  }
  throw new Error('expected the sign-in to be refused');
}

describe('linking a social sign-in to an existing account', () => {
  it('Google with a verified email opens an existing customer account', async () => {
    const u = await makeUser({ email: 'cust@example.com', role: 'customer' });
    const got = await findOrCreateSocialUser({ name: 'X', email: 'CUST@example.com', isVerified: true, trustedForStaff: true });
    expect(String(got._id)).toBe(String(u._id));
  });

  it('an UNVERIFIED provider email never opens an existing account', async () => {
    await makeUser({ email: 'cust2@example.com', role: 'customer' });
    expect(await refusal(findOrCreateSocialUser({ email: 'cust2@example.com', isVerified: false })))
      .toBe('social_email_unverified');
  });

  it.each(['admin', 'staff'])('%s: Facebook (no checkable verification) is refused', async (role) => {
    const extra = role === 'staff' ? { staff: { active: true, team: 'sales' } } : {};
    await makeUser({ email: `${role}@example.com`, role, ...extra });
    expect(await refusal(findOrCreateSocialUser({ email: `${role}@example.com`, isVerified: true, trustedForStaff: false })))
      .toBe('social_staff_not_allowed');
  });

  it('admin: Google with a verified email is still allowed', async () => {
    const u = await makeUser({ email: 'boss@example.com', role: 'admin' });
    const got = await findOrCreateSocialUser({ email: 'boss@example.com', isVerified: true, trustedForStaff: true });
    expect(String(got._id)).toBe(String(u._id));
  });

  it('a company account whose access was removed is refused', async () => {
    await makeUser({ email: 'left@example.com', role: 'customer', companyAccount: true });
    expect(await refusal(findOrCreateSocialUser({ email: 'left@example.com', isVerified: true, trustedForStaff: true })))
      .toBe('social_account_blocked');
  });

  it('a NEW email still creates a customer account (verified flag carried over)', async () => {
    const got = await findOrCreateSocialUser({ name: 'New', email: 'new@example.com', isVerified: false });
    expect(got.role).toBe('customer');
    expect(got.isVerified).toBe(false);
  });
});
