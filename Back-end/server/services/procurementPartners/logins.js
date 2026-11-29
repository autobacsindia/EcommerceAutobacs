/**
 * Procurement makes the supplier's Autobacs Partner login (owner, 2026-11-29:
 * "We create the supplier login in our procurement panel; the supplier installs
 * the app and signs in with the details we share").
 *
 *   create   company + contact + email + phone, linked to a Supplier we already
 *            have OR a new Supplier record → an APPROVED account with a one-time
 *            temporary password, shown to procurement ONCE in the response.
 *   reset    a new temporary password (the old one stops working, every phone is
 *            signed out, a sign-in lock is cleared).
 *   disable / enable  are the existing suspend / unsuspend (accounts.js).
 *
 * The temporary password is generated here, stored only as a bcrypt hash, never
 * logged and never emailed by us — staff share it themselves. Because staff have
 * seen it, `mustChangePassword` keeps every data route shut until the supplier
 * picks their own (middleware/supplierAuth.js).
 *
 * A Supplier record is never deleted (payments point at it), so a create checks
 * everything that can fail (email free, supplier not already linked / active)
 * BEFORE making a new Supplier.
 */
import crypto from 'node:crypto';
import auditLogger from '../auditLogger.js';
import repo, { SUPPLIER_ACCOUNT_STATUS as S } from '../../repositories/supplierPartnerAdminRepository.js';
import { emailKeyOf } from '../../repositories/supplierAccountRepository.js';
import * as supplierService from '../supplierService.js';
import { hashPassword } from '../supplierPortal/auth.js';
import { EMAIL_RE } from '../supplierPortal/validate.js';
import { fail, guard, idOf, iso, requireId, text } from './shared.js';

// No look-alikes (0/O, 1/l/I): it is read off a screen and typed on a phone.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
export const TEMP_PASSWORD_LENGTH = 10;

/** 10 characters, at least 2 digits and 2 letters, from crypto randomness. */
export function temporaryPassword() {
  const pick = (set) => set[crypto.randomInt(set.length)];
  const chars = [pick(DIGITS), pick(DIGITS), pick(LETTERS), pick(LETTERS)];
  while (chars.length < TEMP_PASSWORD_LENGTH) chars.push(pick(LETTERS + DIGITS));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function cleanLogin(input) {
  const companyName = text(input.companyName, 120);
  const contactName = text(input.contactName, 120);
  const email = text(input.email, 160);
  const phone = String(input.phone ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  const city = text(input.city, 80);
  if (companyName.length < 2) throw fail('Enter the company name.', 400);
  if (contactName.length < 2) throw fail('Enter the contact person\'s name.', 400);
  if (!EMAIL_RE.test(email)) throw fail('Enter a valid email — the supplier signs in with it.', 400);
  if (!/^[0-9]{10}$/.test(phone)) throw fail('Phone must be a 10-digit mobile number.', 400);
  return { companyName, contactName, email, phone, city };
}

/** What the panel shows after create / reset. The password appears in this response only. */
function credentialsOf(account, password) {
  return {
    account: {
      id: idOf(account._id),
      companyName: account.companyName,
      contactName: account.contactName,
      email: account.email,
      phone: account.phone,
      status: account.status,
      supplierId: idOf(account.supplierId),
      mustChangePassword: account.mustChangePassword === true,
      createdAt: iso(account.createdAt),
    },
    credentials: { email: account.email, temporaryPassword: password },
  };
}

export async function createLogin(actor, input = {}, req) {
  guard(actor);
  const mode = input.mode === 'link' ? 'link' : input.mode === 'new' ? 'new' : null;
  if (!mode) throw fail('Choose "a supplier we already have" or "a new supplier".', 400);
  const clean = cleanLogin(input);
  const emailKey = emailKeyOf(clean.email);

  const taken = await repo.findAccountByEmailKey(emailKey);
  if (taken) throw fail(`${clean.email} already has an app login (${taken.companyName}). Use "Reset password" on it instead.`, 409, 'EMAIL_TAKEN');

  let supplierId;
  if (mode === 'link') {
    supplierId = requireId(input.supplierId, 'supplier');
    const s = await supplierService.get(actor, supplierId);
    if (!s.active) throw fail(`${s.name} is marked inactive — reactivate it in Suppliers first.`, 409);
    const other = await repo.findAccountBySupplierId(supplierId);
    if (other) throw fail(`${s.name} already has an app login (${other.companyName}).`, 409, 'SUPPLIER_LINKED');
  } else {
    const s = await supplierService.create(actor, {
      name: clean.companyName,
      contactPerson: clean.contactName,
      phone: clean.phone,
      email: clean.email,
      address: clean.city,
      notes: 'Login made for the Autobacs Partner app.',
      payment: { method: 'none' },
    }, req);
    supplierId = s.id;
  }

  const password = temporaryPassword();
  let account;
  try {
    account = await repo.createAccount({
      ...clean,
      emailKey,
      passwordHash: await hashPassword(password),
      // Procurement vouches for the supplier: no sign-up review, no email code.
      status: S.APPROVED,
      emailVerifiedAt: new Date(),
      mustChangePassword: true,
      supplierId,
      createdByStaffName: actor.name || '',
      reviewedAt: new Date(),
      reviewedBy: actor._id,
      reviewedByName: actor.name || '',
    });
  } catch (err) {
    // Two creates raced on the same email / supplier: the unique index kept one.
    if (err?.code === 11000) throw fail('That email or supplier got an app login a moment ago. Refresh the list.', 409, 'EMAIL_TAKEN');
    throw err;
  }
  auditLogger.logAction(req, 'CREATE', 'SupplierAccount', account._id, { mode, supplierId, by: 'procurement' });
  return credentialsOf(account, password);
}

/** A fresh temporary password for a login. Works for any status; a suspended login stays suspended. */
export async function resetLogin(actor, id, req) {
  guard(actor);
  const accountId = requireId(id, 'supplier');
  const password = temporaryPassword();
  const account = await repo.setTemporaryPassword(accountId, await hashPassword(password));
  if (!account) throw fail('That supplier was not found.', 404);
  auditLogger.logAction(req, 'RESET_PASSWORD', 'SupplierAccount', accountId, { by: 'procurement' });
  return credentialsOf(account, password);
}
