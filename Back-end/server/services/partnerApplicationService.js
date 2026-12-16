/**
 * Partnership applications — validation and submit (POST /api/v1/partnership).
 *
 * Where they go: the GTM leads sheet, as a `partner_application` lead
 * (leadSyncService.upsertFromPartnerApplication). Reusing the CRM every other
 * website lead lives in means sales sees, claims and follows these up exactly
 * like a consultation — no second inbox.
 *
 * Double submits: the form sends a `submissionId` minted once per filled form.
 * The first request with an id claims it (Redis SET NX, memory fallback); a
 * repeat inside PARTNER_SUBMISSION_DEDUPE_SEC is answered "already received"
 * without a second write. If the write fails the claim is released, so the
 * visitor's retry goes through.
 *
 * Alert: a saved application queues `send-admin-partner-application-alert`
 * ({ leadId, submissionId }), the same way a consultation request does — an
 * email to the sales inbox plus a line in #sales asking GTM to follow up
 * (services/adminNotificationService.js, services/chatBusinessUpdates.js).
 * A duplicate or a honeypot hit queues nothing. The job carries ids only; the
 * worker reads the details back from the lead, so no applicant data sits in Redis.
 */

import leadSyncService from './leadSyncService.js';
import leadRepository from '../repositories/leadRepository.js';
import { enqueueNotification } from '../queue/queues.js';
import { getRedisClient, isRedisHealthy } from './redisClient.js';
import { toE164India } from '../utils/identity.js';
import { normalizeGstin, validateGstin } from '../utils/gstin.js';
import {
  PARTNER_BUSINESS_TYPES,
  PARTNER_LIMITS,
  PARTNER_SUBMISSION_DEDUPE_SEC,
} from '../config/partnership.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SUBMISSION_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

/** Trimmed single-line text; inner runs of whitespace collapse to one space. */
const oneLine = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/** Trimmed multi-line text; keeps line breaks, drops control characters. */
const multiLine = (v) =>
  typeof v === 'string'
    ? [...v.replace(/\r\n?/g, '\n')]
      .filter((ch) => ch === '\n' || ch === '\t' || (ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f))
      .join('')
      .trim()
    : '';

/**
 * Validate and normalise a submitted application.
 * Pure: no I/O, so the rules are unit-testable on their own.
 *
 * @param {object} body - raw req.body
 * @returns {{ ok: true, value: object } | { ok: false, errors: Record<string,string> } | { ok: true, spam: true }}
 */
export function validatePartnerApplication(body) {
  const b = body && typeof body === 'object' ? body : {};

  // Honeypot: a field real visitors never see (hidden off-screen, not focusable).
  // Bots that fill every input fill it. Answer as if it worked and store nothing,
  // so the bot learns nothing.
  if (oneLine(b.website)) return { ok: true, spam: true };

  const errors = {};
  const L = PARTNER_LIMITS;

  const businessName = oneLine(b.businessName);
  if (businessName.length < 2) errors.businessName = 'Please enter your business name.';
  else if (businessName.length > L.businessName) errors.businessName = `Keep the business name under ${L.businessName} characters.`;

  const businessType = oneLine(b.businessType).toLowerCase();
  if (!Object.hasOwn(PARTNER_BUSINESS_TYPES, businessType)) errors.businessType = 'Please choose your business type.';

  const contactName = oneLine(b.contactName);
  if (contactName.length < 2) errors.contactName = 'Please enter the contact person’s name.';
  else if (contactName.length > L.contactName) errors.contactName = `Keep the name under ${L.contactName} characters.`;

  const phone = toE164India(oneLine(b.phone));
  if (!phone) errors.phone = 'Please enter a valid 10-digit Indian mobile number.';

  const email = oneLine(b.email).toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) errors.email = 'Please enter a valid email address.';

  const city = oneLine(b.city);
  if (city.length < 2) errors.city = 'Please enter your city.';
  else if (city.length > L.city) errors.city = `Keep the city under ${L.city} characters.`;

  const state = oneLine(b.state);
  if (state.length < 2) errors.state = 'Please choose your state.';
  else if (state.length > L.state) errors.state = 'Please choose your state.';

  // GSTIN is optional; when given it must be a real one (format, state code, check digit).
  let gstin = null;
  if (oneLine(b.gstin)) {
    const g = validateGstin(normalizeGstin(b.gstin));
    if (g.valid) gstin = g.gstin;
    else errors.gstin = g.message;
  }

  const yearsRaw = typeof b.yearsInBusiness === 'number' ? b.yearsInBusiness : oneLine(String(b.yearsInBusiness ?? ''));
  const years = yearsRaw === '' ? NaN : Number(yearsRaw);
  if (!Number.isInteger(years) || years < 0 || years > L.maxYears) {
    errors.yearsInBusiness = 'Please enter years in business as a whole number (0 if you are just starting).';
  }

  const interests = oneLine(b.interests);
  if (interests.length < 2) errors.interests = 'Tell us which brands or categories you are interested in.';
  else if (interests.length > L.interests) errors.interests = `Keep this under ${L.interests} characters.`;

  const message = multiLine(b.message);
  if (message.length > L.message) errors.message = `Keep the message under ${L.message} characters.`;

  const submissionId = oneLine(b.submissionId);
  if (!SUBMISSION_ID_RE.test(submissionId)) errors.submissionId = 'Please reload the page and try again.';

  if (Object.keys(errors).length) return { ok: false, errors };

  const value = {
    businessName, businessType, contactName, phone, email, city, state, gstin,
    yearsInBusiness: years, interests, message, submissionId,
  };
  value.summary = summarise(value);
  return { ok: true, value };
}

/** The one history line sales reads on the lead: the whole application. */
function summarise(v) {
  const parts = [
    `Partnership application — ${v.businessName} (${PARTNER_BUSINESS_TYPES[v.businessType]})`,
    `${v.city}, ${v.state}`,
    `${v.yearsInBusiness} ${v.yearsInBusiness === 1 ? 'year' : 'years'} in business`,
    v.gstin ? `GSTIN ${v.gstin}` : 'No GSTIN given',
    `Interested in: ${v.interests}`,
  ];
  if (v.message) parts.push(`Message: ${v.message}`);
  return parts.join(' · ');
}

// ── Double-submit claim ─────────────────────────────────────────────────────────

const memoryClaims = new Map(); // key → expiry ms; used only while Redis is unavailable
const claimKey = (id) => `partner-apply:${id}`;

async function claimSubmission(id) {
  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try {
      return Boolean(await redis.set(claimKey(id), '1', 'NX', 'EX', PARTNER_SUBMISSION_DEDUPE_SEC));
    } catch { /* fall through to the in-process guard */ }
  }
  const now = Date.now();
  const until = memoryClaims.get(id);
  if (until && until > now) return false;
  if (memoryClaims.size > 5000) memoryClaims.clear(); // bounded; a lost entry only re-allows a retry
  memoryClaims.set(id, now + PARTNER_SUBMISSION_DEDUPE_SEC * 1000);
  return true;
}

async function releaseSubmission(id) {
  memoryClaims.delete(id);
  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try { await redis.del(claimKey(id)); } catch { /* the TTL clears it */ }
  }
}

/**
 * Save a validated application as a lead.
 * @returns {Promise<{ status: 'created' | 'duplicate' }>}
 * @throws when the lead write fails (the claim is released first)
 */
export async function submitPartnerApplication(value, { notify = enqueueNotification } = {}) {
  const first = await claimSubmission(value.submissionId);
  if (!first) return { status: 'duplicate' };
  let lead;
  try {
    lead = await leadSyncService.upsertFromPartnerApplication(value);
    if (!lead) throw new Error('lead not saved');
  } catch (err) {
    await releaseSubmission(value.submissionId);
    throw err;
  }
  // Best-effort and never throws (queue down → logged, the lead is still on the sheet).
  try {
    notify(PARTNER_ALERT_JOB, { leadId: String(lead._id), submissionId: value.submissionId });
  } catch (err) {
    console.error('[partnership] alert not queued:', err.message);
  }
  return { status: 'created' };
}

/** Queue job that tells sales a partner application arrived. */
export const PARTNER_ALERT_JOB = 'send-admin-partner-application-alert';

/**
 * Read an application back from its lead for the alert. The lead's
 * `partner_application` source holds the latest snapshot; the history line with
 * this submissionId holds the full text (message included). If the person
 * re-applied before the job ran, the snapshot is the newer one — still the
 * right business to call.
 *
 * @returns {Promise<null | { leadId: string, name: string, email: string, phone: string,
 *   businessName: string, businessType: string, businessTypeLabel: string, city: string,
 *   state: string, gstin: string|null, yearsInBusiness: number, interests: string, summary: string }>}
 */
export async function loadPartnerApplication({ leadId, submissionId } = {}) {
  if (!leadId) return null;
  const lead = await leadRepository.findById(leadId);
  if (!lead) return null;
  const source = (lead.sources || []).find((s) => s.type === 'partner_application');
  if (!source) return null;
  const snap = source.snapshot || {};
  const entry = [...(lead.activities || [])]
    .reverse()
    .find((a) => a?.meta?.partnerApplication && (!submissionId || a.meta.submissionId === submissionId));
  return {
    leadId: String(lead._id),
    name: lead.name || '',
    email: lead.email || '',
    phone: toE164India(lead.phone || '') || lead.phone || '',
    businessName: snap.businessName || '',
    businessType: snap.businessType || '',
    businessTypeLabel: PARTNER_BUSINESS_TYPES[snap.businessType] || snap.businessType || '',
    city: snap.city || '',
    state: snap.state || '',
    gstin: snap.gstin || null,
    yearsInBusiness: snap.yearsInBusiness ?? null,
    interests: snap.interests || '',
    summary: entry?.notes || '',
  };
}

/** Test hook: forget in-process claims between tests. */
export const __resetPartnerClaimsForTests = () => memoryClaims.clear();
