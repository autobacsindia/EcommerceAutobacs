/**
 * The customer record a Carkart buyer's orders belong to: one per supplier account,
 * made with the first order.
 *
 * It is a separate record on purpose. We never look for "their" website account by
 * email or phone: neither proves it is the same person, and guessing wrong would put
 * a company's orders in a stranger's account. Its email is an internal one that
 * cannot receive mail (utils/customerContact.js), so nobody can sign in to it or
 * reset its password; the buyer sees these orders in the Partner app.
 *
 * Created once even under concurrent accepts: the email comes from the account id and
 * User.email is unique, so the second create fails and loads the first. `partnerAccount`
 * is checked before the record is used, so an account that merely has that email is refused.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import accounts from '../../../repositories/supplierAccountRepository.js';
import userRepository from '../../../repositories/userRepository.js';
import { fail, notFound } from '../errors.js';

export const PARTNER_CUSTOMER_DOMAIN = 'partner.autobacs.invalid';
export const buyerEmailFor = (accountId) => `partner-${accountId}@${PARTNER_CUSTOMER_DOMAIN}`;

const refuse = (accountId, why) => {
  console.error(`[Carkart] customer record of partner ${accountId} refused: ${why}`);
  return fail(409, 'BUYER_RECORD', 'We could not open your customer record. Please contact our sales team.');
};

/** @returns {Promise<{ userId: string, updatesEmail: string }>} */
export async function ensureBuyerUser(accountId) {
  const account = await accounts.findById(accountId);
  if (!account) throw notFound();
  const mine = (u) => u && !u.deletedAt && String(u.partnerAccount || '') === String(account._id);
  const updatesEmail = account.emailVerifiedAt ? account.email.toLowerCase() : '';

  if (account.buyerUserId) {
    const user = await userRepository.findById(account.buyerUserId);
    if (!mine(user)) throw refuse(accountId, 'the linked customer is not this partner\'s');
    return { userId: String(user._id), updatesEmail };
  }

  const email = buyerEmailFor(account._id);
  let user = await userRepository.findByEmail(email);
  if (!user) {
    try {
      user = await userRepository.create({
        name: account.companyName,
        email,
        // Nobody knows it: this record is not for signing in.
        passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10),
        isVerified: false,
        mustResetPassword: true,
        partnerAccount: account._id,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      user = await userRepository.findByEmail(email);
    }
  }
  if (!mine(user)) throw refuse(accountId, 'its internal email belongs to another record');
  await accounts.updateWhere({ _id: account._id, buyerUserId: null }, { $set: { buyerUserId: user._id } });
  return { userId: String(user._id), updatesEmail };
}
