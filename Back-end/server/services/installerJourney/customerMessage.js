/**
 * The customer's installation-date email: once when the customer AND the installer have
 * said yes to a day, and once more only when the day, the place or the installer really
 * changes after that.
 *
 *   switch     team-panel / installer-customer-messages, OFF until the owner has read the
 *              wording. While it is off nothing is sent or marked, and GTM is asked to tell
 *              the customer instead (alerts.js).
 *   once       the record keeps a fingerprint of what the customer was last told. The same
 *              details never go out twice, whatever is retried, and a burst of corrections
 *              becomes one email: the job waits a little and reads the latest.
 *   no old     only a save that settles or changes the details queues one, so turning the
 *   surprises  switch on messages nobody about earlier orders.
 *   true       a problem with the product, a cancelled order, a day that has passed or a day
 *              being re-agreed sends nothing.
 *
 * The fingerprint sits beside the journey, not in it, and does not bump `rev`: a step saved
 * at the same moment neither loses it nor is refused because of it.
 */
import crypto from 'node:crypto';
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import installerMessageRepository from '../../repositories/installerMessageRepository.js';
import orderRepository from '../../repositories/orderRepository.js';
import AppError from '../../utils/AppError.js';
import { isInternalEmail } from '../../utils/customerContact.js';
import { DEFAULT_WORDING, MESSAGE_WORDS, WORDINGS, placeOf, wordingProblem } from '../../utils/installerMessage.js';
import { emailUpdatesOptedOut, orderUpdatesEmailTo } from '../../utils/orderUpdatesEmail.js';
import { istDay } from '../../utils/parcelEta.js';
// Namespace import: many tests stub the queue module with only the parts they use.
import * as queues from '../../queue/queues.js';
import auditLogger from '../auditLogger.js';
import emailHandler from '../emailHandler.js';
import { isFeatureOn } from '../featureFlagService.js';
import { journeyOf, openProblem } from './rules.js';

export const INSTALLER_EMAIL_JOB = 'send-installer-date-email';
export const SETTLE_MS = 2 * 60 * 1000;
/** A claim older than this belongs to a worker that died mid-send. */
export const CLAIM_LEASE_MS = 5 * 60 * 1000;

export const customerMessagesOn = () => isFeatureOn('team-panel', 'installer-customer-messages');

/** A fingerprint of what the customer would be told now; '' when there is nothing true to say. */
export function detailsHash(r) {
  const j = journeyOf(r);
  if (!r?.installer || r.status === 'removed' || !j.agreed || j.fitted || openProblem(j) || !placeOf(r.installer)) return '';
  const { name, phone } = r.installer;
  return crypto.createHash('sha256').update(JSON.stringify([j.agreed.date, placeOf(r.installer), name, phone || ''])).digest('hex').slice(0, 24);
}

/** After a save. Best effort: a queue that is down never fails the person's click. */
export async function queueCustomerMessage(orderId, before, after) {
  try {
    const hash = detailsHash(after);
    if (!hash || hash === detailsHash(before) || hash === after.customerMessage?.hash) return;
    if (!process.env.REDIS_URL || !await customerMessagesOn()) return;
    await queues.getNotificationsQueue().add(INSTALLER_EMAIL_JOB, { orderId: String(orderId) }, { delay: SETTLE_MS });
  } catch (err) {
    console.error(`[InstallerMessage] could not queue the email for order ${orderId}:`, err?.message);
  }
}

/** The worker's job. @returns {Promise<{ status: string }>} throws only on a failure worth retrying */
export async function emailInstallerDate(orderId, { now = new Date() } = {}) {
  if (!await customerMessagesOn()) return { status: 'off' };
  const [order, record] = await Promise.all([
    orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]),
    orderInstallerRepository.findByOrder(orderId),
  ]);
  const hash = detailsHash(record);
  if (!order || !hash) return { status: 'not-current' };
  if (['cancelled', 'returned', 'refunded'].includes(order.status) || record.journey.agreed.date < istDay(now)) return { status: 'not-current' };
  if (record.customerMessage?.hash === hash) return { status: 'already-sent' };
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' };
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const to = String(orderUpdatesEmailTo(order, user) ?? '').trim();
  if (!to || isInternalEmail(to)) return { status: 'no-recipient' };

  if (!await orderInstallerRepository.claimMessage(orderId, hash, now, new Date(now.getTime() - CLAIM_LEASE_MS))) return { status: 'busy' };
  const kind = record.customerMessage?.hash ? 'changed' : 'first';
  let result;
  try {
    const wording = (await installerMessageRepository.find())?.[kind] || DEFAULT_WORDING[kind];
    result = await emailHandler.sendInstallerDate({ to, order, user, record, wording, kind, key: hash });
  } catch (err) {
    await orderInstallerRepository.releaseMessage(orderId, hash);
    throw err;
  }
  if (result?.success) {
    await orderInstallerRepository.messageSent(orderId, hash, now);
    return { status: 'sent' };
  }
  await orderInstallerRepository.releaseMessage(orderId, hash);
  if (result?.retryable === false || result?.skipped) return { status: 'not-sent' };
  throw new Error(`Installer date email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}

/** For the staff card: has the customer been told the details as they stand? */
export const customerToldView = (r) => ({
  at: r?.customerMessage?.at || null,
  upToDate: !!r?.customerMessage?.hash && r.customerMessage.hash === detailsHash(r),
});

// ── The wording (admin) ────────────────────────────────────────────────────

const shape = async (doc) => ({
  on: await customerMessagesOn(),
  rev: doc?.rev || 0,
  updatedByName: doc?.updatedByName || '',
  updatedAt: doc?.updatedAt || null,
  words: MESSAGE_WORDS.map(({ key, label, sample, must = false }) => ({ key, label, sample, must })),
  wording: Object.fromEntries(WORDINGS.map((k) => [k, doc?.[k] || DEFAULT_WORDING[k]])),
  standard: DEFAULT_WORDING,
});
export const getWording = async () => shape(await installerMessageRepository.find());

const textOf = (v, max) => {
  const t = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  if (t.length > max) throw new AppError(`Keep it under ${max} letters.`, 400, { expose: true });
  return t;
};

export async function saveWording(actor, input = {}, req = null) {
  const next = {};
  for (const k of WORDINGS) {
    const w = { subject: textOf(input.wording?.[k]?.subject, 150), body: textOf(input.wording?.[k]?.body, 2000) };
    const why = wordingProblem(w);
    if (why) throw new AppError(`${k === 'first' ? 'First message' : 'Change message'}: ${why}`, 400, { expose: true });
    next[k] = w;
  }
  const rev = Number(input.rev);
  if (!Number.isInteger(rev) || rev < 0) throw new AppError('Please reload the page and try again.', 400, { expose: true });
  const saved = await installerMessageRepository.save(rev, { ...next, updatedBy: actor._id, updatedByName: actor.name || '' });
  if (!saved) throw new AppError('Someone else just changed this wording. Reload to see it.', 409, { expose: true });
  auditLogger.logAction(req, 'UPDATE', 'InstallerMessageConfig', null, { rev: saved.rev });
  return shape(saved);
}
