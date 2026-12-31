/**
 * Which phones ring for a customer's call, and what they hear when nobody picks up
 * (owner, 2026-12-31).
 *
 *   a new customer       every available salesperson
 *   somebody's customer  that salesperson only, never a colleague. Busy, on leave or not
 *                        picking up: the caller hears that they will call back, and the
 *                        call back is theirs (callLogService.js)
 *   nobody available     no phone rings; the caller hears the message
 *
 * A customer belongs to the POSITION, not the person: the calling SIM and the panel login
 * are the company's. A replacement on the same login keeps the customers without any
 * change; on a new login, whoever now has the old login's phone number has them.
 *
 * Exotel asks us twice (middleware/exotelWebhook.js): GET …/route from the Connect applet
 * ("Dial Whom" = URL) and GET …/say from the Greeting applet on its "nobody answers" and
 * "didn't dial anyone" exits. Docs: docs.exotel.com, "programmable connect" and "greeting
 * applet". Exotel waits 5 seconds, then uses the applet's fallback.
 *
 * Off unless CALL_ROUTING=on. CALL_PARALLEL_RING=on rings a new customer's call on all
 * phones at once: Exotel charges for it, so it is its own switch. Without it Exotel tries
 * them one after the other.
 */
import crypto from 'crypto';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { AVAILABILITY } from '../../models/SalesAvailability.js';
import { OPEN_LEAD_STATUSES } from '../../config/leadConstants.js';
import { normalizePhone, toE164India } from '../../utils/identity.js';
import { teamAvailability } from './availability.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** Exotel's own limit on phones rung together. */
export const MAX_PHONES = 10;
const RING_ONE_SEC = 30;
/** Per phone when they are tried one after the other: the caller is waiting. */
const RING_EACH_SEC = 20;
/** Exotel cuts a call after 15 minutes unless told otherwise; this is its maximum. */
const MAX_TALK_SEC = 4500;

export const SAY = Object.freeze({
  NOBODY: 'Our customer support team will contact you shortly. Thank you for calling.',
  BUSY: 'Your salesperson is busy right now and will call you back shortly. Thank you for calling.',
  AWAY: 'Your salesperson is not available right now and will call you back. Thank you for calling.',
});

export const callRoutingOn = () => process.env.CALL_ROUTING === 'on';
const parallelOn = () => process.env.CALL_PARALLEL_RING === 'on';

/**
 * Whose customer a caller is: whoever follows them up (their lead, open or closed), else
 * whoever answered them last.
 * @returns {Promise<null | { person: object|null }>} null = nobody's yet; `person` is the
 *   teamAvailability entry, or null when the position is empty (left, not replaced yet)
 */
export async function customerOwner(callerPhone, { now = new Date(), team } = {}) {
  if (!callerPhone) return null;
  const lead = await leadRepository.findForPhone(callerPhone, OPEN_LEAD_STATUSES);
  const id = idOf(lead?.assignedRep?.user) || idOf((await phoneCalls.lastAnsweredBefore(callerPhone, now))?.agent);
  if (!id) return null;
  const people = team || await teamAvailability(now);
  const person = people.find((p) => idOf(p.user) === id);
  if (person) return { person };

  const before = await userRepository.findById(id);
  // The admin oversees and never holds customers.
  if (!before || before.role === 'admin') return null;
  const sim = normalizePhone(before.phone);
  return { person: (sim && people.find((p) => normalizePhone(p.user.phone) === sim)) || null };
}

/** The same call always gets the same order; different calls start with different people. */
const turn = (callId, phone) => crypto.createHash('sha256').update(`${callId}:${phone}`).digest('hex');

/**
 * The phones to ring for one call.
 * @returns {Promise<{ phones: string[], owned: boolean }>} 10-digit numbers, may be empty
 */
export async function phonesFor({ callerPhone, callId }, { now = new Date() } = {}) {
  const team = await teamAvailability(now);
  const caller = normalizePhone(callerPhone);
  const phonesOf = (people) => [...new Set(people
    .filter((p) => p.status === AVAILABILITY.AVAILABLE)
    .map((p) => normalizePhone(p.user.phone))
    .filter((phone) => phone && phone !== caller))];

  // One of our own people redialling the business number is nobody's customer.
  const ours = !!caller && team.some((p) => normalizePhone(p.user.phone) === caller);
  const owner = ours ? null : await customerOwner(caller, { now, team });
  if (owner) return { phones: phonesOf(owner.person ? [owner.person] : []), owned: true };
  const phones = phonesOf(team).sort((a, b) => turn(callId, a).localeCompare(turn(callId, b)));
  return { phones: phones.slice(0, MAX_PHONES), owned: false };
}

/** Exotel's answer for the Connect applet. No numbers = its "didn't dial anyone" exit. */
export function connectReply({ phones }) {
  const together = parallelOn() && phones.length > 1;
  return {
    fetch_after_attempt: false,
    destination: { numbers: phones.map(toE164India) },
    record: true,
    recording_channels: 'single',
    max_ringing_duration: together || phones.length === 1 ? RING_ONE_SEC : RING_EACH_SEC,
    max_conversation_duration: MAX_TALK_SEC,
    ...(together ? { parallel_ringing: { activate: true, max_parallel_attempts: phones.length } } : {}),
  };
}

/** What a caller hears when nobody picked up. Never throws: they must hear something. */
export async function messageFor(callerPhone, { now = new Date() } = {}) {
  if (!callRoutingOn()) return SAY.NOBODY;
  try {
    const owner = await customerOwner(normalizePhone(callerPhone), { now });
    if (!owner?.person) return SAY.NOBODY;
    return ['leave', 'closed'].includes(owner.person.why) ? SAY.AWAY : SAY.BUSY;
  } catch (err) {
    console.error('[CallRouting] whose customer is unknown, playing the usual message:', err.message);
    return SAY.NOBODY;
  }
}

export default { callRoutingOn, customerOwner, phonesFor, connectReply, messageFor };
