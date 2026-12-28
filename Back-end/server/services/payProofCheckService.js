import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import paymentProofClaimRepository from '../repositories/paymentProofClaimRepository.js';
import { slipReaderConfig } from '../config/slipReader.js';
import { verifyReadToken, findReferenceUse, referenceKey, sha256 } from './slipReader/slipReaderService.js';

/**
 * The admin's payment-screenshot check (owner decision 2026-12-15).
 *
 * When the admin pays one payment request (markPaid) or several in one transfer
 * (payBatch), the amount on the attached screenshot must equal what the SERVER
 * says is owed for exactly those requests. The amount is never taken from the
 * browser: the slip reader (services/slipReader) signs what it read together with
 * a hash of the exact file, and this check re-verifies that signature here.
 *
 *   - read, same amount                 → allowed ('matched')
 *   - read, different amount            → 400 AMOUNT_MISMATCH — no typed reason can override it
 *   - not readable / reader off /
 *     no screenshot (cash) / foreign    → allowed only with a typed reason ('manual'),
 *                                         shown to accounts on the payment and in chat
 *   - UTR or screenshot already used    → 409, also under a race (PaymentProofClaim's unique key)
 *
 * Exact match only, to the paisa: a bank / UPI transfer is never off by a rupee.
 *
 * PAY_PROOF_CHECK=off switches it off (emergency only; default ON). The test
 * setup switches it off so older payment tests keep testing what they test;
 * tests/payProofCheck.test.js runs with it on.
 */

export const AMOUNT_MISMATCH = 'Payment amount does not match. Please check the screenshot and payment details.';
export const REASON_NEEDED = 'The amount on the screenshot could not be checked. Type why you are sure this payment is right — accounts will see it.';
export const NOT_READ_YET = 'The screenshot has not been checked yet — remove it and attach it again so its amount can be read.';
export const MIN_REASON = 5;

// Exposed: every message names only what the payer / accounts already see (amount, UTR, PR number).
const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const idOf = (v) => (v?._id ?? v)?.toString?.() ?? '';
const paise = (n) => Math.round(Number(n) * 100);
const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const payProofCheckOn = () => String(process.env.PAY_PROOF_CHECK || '').toLowerCase() !== 'off';

/** A reference worth claiming: 6+ letters/digits once spaces and dashes are gone ('NA', 'cash' are not). */
export const claimableRef = (raw) => {
  const key = referenceKey(raw);
  return /^[A-Z0-9]{6,40}$/.test(key) ? key : '';
};

/**
 * Check the screenshot(s) against what is owed. Throws on a mismatch or a reused
 * UTR / screenshot; otherwise returns what to store and what to claim.
 *
 * @param {object} actor            the admin paying
 * @param {object} input
 * @param {string} [input.slipRead] the token the slip reader returned for the screenshot
 * @param {object[]} input.files    the multer files being saved as payment proof
 * @param {number} input.expectedAmount rupees, computed by the server from the selected request(s)
 * @param {string} [input.reference] the UTR typed by the admin
 * @param {string} [input.reason]   why the admin is sure, when the amount could not be checked
 * @param {boolean} [input.foreign] a foreign-currency bill: the screenshot is not in rupees
 * @param {string} [input.excludeId] the request being paid (its own UTR is not a duplicate)
 * @returns {Promise<{ proofCheck: object|null, claimKeys: string[], manual: boolean }>}
 */
export async function checkPayProof(actor, { slipRead, files = [], expectedAmount, reference, reason, foreign = false, excludeId } = {}) {
  if (!payProofCheckOn()) return { proofCheck: null, claimKeys: [], manual: false };
  const uploads = (Array.isArray(files) ? files : [files]).filter((f) => f?.buffer?.length);
  const hashes = uploads.map((f) => sha256(f.buffer));

  // What the reader signed — only for this admin and one of THESE files.
  const token = typeof slipRead === 'string' && slipRead ? verifyReadToken(slipRead) : null;
  const read = token && token.u === idOf(actor?._id) && hashes.includes(token.h) ? token : null;
  const readOk = read && read.s !== 'failed';
  const amountRead = readOk && Number.isFinite(Number(read.f?.amount)) && Number(read.f.amount) > 0 ? Number(read.f.amount) : null;
  const referenceRead = readOk ? String(read.f?.reference || '').slice(0, 60) : '';
  const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);

  let status;
  if (amountRead != null && !foreign) {
    if (paise(amountRead) !== paise(expectedAmount)) throw fail(AMOUNT_MISMATCH, 400);
    status = 'matched';
  } else {
    // A screenshot attached while the reader works must have been tried first —
    // otherwise a typed reason would simply skip the check.
    if (uploads.length && !read && slipReaderConfig().enabled && !foreign) throw fail(NOT_READ_YET, 400);
    if (why.length < MIN_REASON) throw fail(REASON_NEEDED, 400);
    status = 'manual';
  }

  // Reused UTR — typed or read — or reused screenshot.
  const refKeys = [...new Set([claimableRef(reference), claimableRef(referenceRead)].filter(Boolean))];
  for (const key of refKeys) {
    const usedOn = await findReferenceUse(key, { excludeId });
    if (usedOn) throw fail(`This UTR / reference (${key}) is already used on ${usedOn}. Check you have the right screenshot.`, 409);
  }
  const claimKeys = [...new Set([...hashes.map((h) => `img:${h}`), ...refKeys.map((k) => `utr:${k}`)])];
  const earlier = claimKeys.length ? await paymentProofClaimRepository.findAnyKey(claimKeys) : null;
  if (earlier) throw fail(reusedMessage(earlier), 409);

  return {
    manual: status === 'manual',
    claimKeys,
    proofCheck: {
      status,
      expectedAmount: Number.isFinite(Number(expectedAmount)) ? Number(expectedAmount) : null,
      amountRead,
      referenceRead,
      reason: status === 'manual' ? why : '',
      checkedAt: new Date(),
    },
  };
}

/**
 * The same check for a CORRECTION of a paid payment's record (editPayment — the admin
 * or accounts). Nothing is being paid, so no reason is demanded here (the edit asks
 * for its own); but a new screenshot whose amount was read must show what was paid,
 * and a new UTR / screenshot must not be one already used on something else.
 *
 * @param {object} actor
 * @param {object} input
 * @param {string} [input.slipRead]   the reader's token for a newly attached screenshot
 * @param {object[]} input.files      newly attached screenshots
 * @param {number} input.expectedAmount rupees the record says were paid (server-side)
 * @param {string} [input.reference]  the NEW UTR, only when it changed
 * @param {boolean} [input.foreign]   a foreign bill: its screenshot is not in rupees
 * @param {string} [input.excludeId]  the payment being corrected
 * @returns {Promise<{ claimKeys: string[] }>}
 */
export async function checkEditProof(actor, { slipRead, files = [], expectedAmount, reference, foreign = false, excludeId } = {}) {
  if (!payProofCheckOn()) return { claimKeys: [] };
  const uploads = (Array.isArray(files) ? files : [files]).filter((f) => f?.buffer?.length);
  const hashes = uploads.map((f) => sha256(f.buffer));
  const token = typeof slipRead === 'string' && slipRead ? verifyReadToken(slipRead) : null;
  const read = token && token.u === idOf(actor?._id) && hashes.includes(token.h) && token.s !== 'failed' ? token : null;
  const amountRead = read && Number(read.f?.amount) > 0 ? Number(read.f.amount) : null;
  if (amountRead != null && !foreign && paise(amountRead) !== paise(expectedAmount)) throw fail(AMOUNT_MISMATCH, 400);

  const refKeys = [claimableRef(reference)].filter(Boolean);
  for (const key of refKeys) {
    const usedOn = await findReferenceUse(key, { excludeId });
    if (usedOn) throw fail(`This UTR / reference (${key}) is already used on ${usedOn}. Check you have the right screenshot.`, 409);
  }
  const claimKeys = [...new Set([...hashes.map((h) => `img:${h}`), ...refKeys.map((k) => `utr:${k}`)])];
  const earlier = claimKeys.length ? await paymentProofClaimRepository.findAnyKey(claimKeys) : null;
  if (earlier) throw fail(reusedMessage(earlier), 409);
  return { claimKeys };
}

/** A corrected payment's OLD UTR is no longer theirs: free it, in the edit's transaction. */
export async function releaseRefClaim(oldReference, paymentRequests = [], session) {
  const key = claimableRef(oldReference);
  if (!key || !payProofCheckOn()) return;
  const ids = paymentRequests.map((r) => new mongoose.Types.ObjectId(idOf(r)));
  await paymentProofClaimRepository.deleteKeyForInSession(`utr:${key}`, ids, session);
}

/** Let go of a payment's own claims (UTR, screenshots) in the caller's transaction. */
export async function releaseClaims(keys, requestId, session) {
  const own = [new mongoose.Types.ObjectId(idOf(requestId))];
  for (const key of keys || []) await paymentProofClaimRepository.deleteKeyForInSession(key, own, session);
}

export function reusedMessage(claim) {
  const what = claim.key.startsWith('img:') ? 'This payment screenshot' : `This UTR / reference (${claim.key.slice(4)})`;
  return `${what} is already used on ${claim.label || 'another payment'}. Check you have the right screenshot.`;
}

/**
 * Record the claims, inside the transaction that marks the payment(s) paid. A
 * second payment racing with the same screenshot / UTR fails here on the unique
 * key and its whole transaction is rolled back.
 */
export async function claimPayProof(claimKeys, { paymentRequests = [], label = '', batch = '', by } = {}, session) {
  if (!claimKeys?.length) return;
  const ids = paymentRequests.map((r) => new mongoose.Types.ObjectId(idOf(r)));
  try {
    await paymentProofClaimRepository.insertInSession(claimKeys.map((key) => ({ key, paymentRequests: ids, label: label.slice(0, 300), batch, by })), session);
  } catch (err) {
    if (err?.code === 11000 || err?.writeErrors?.some?.((e) => e.code === 11000)) {
      const dup = String(err?.keyValue?.key || err?.writeErrors?.[0]?.err?.op?.key || '');
      throw fail(reusedMessage({ key: dup || 'img:', label: 'another payment made just now' }), 409);
    }
    throw err;
  }
}

/** One line for the chat / audit trail when the admin paid on a typed reason. */
export const manualNote = (proofCheck) => (proofCheck?.status === 'manual'
  ? `⚠️ Screenshot amount checked by hand (${inr(proofCheck.expectedAmount || 0)}): “${proofCheck.reason}”`
  : '');

export default { checkPayProof, checkEditProof, claimPayProof, releaseRefClaim, manualNote, payProofCheckOn, AMOUNT_MISMATCH };
