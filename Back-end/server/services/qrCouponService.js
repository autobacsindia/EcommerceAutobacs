/**
 * QR coupons: scan → short form → a personal one-use code.
 *
 *   Vyshnav, 98470 12314, vyshnav@example.com → VYSH14128, valid until the campaign ends
 *   (at least 24 hours)
 *   Logs in with that same (verified) email, cart of ₹31,000 → the server takes the
 *   discount off; the customer sees rupees, never a percentage.
 *
 * This file issues coupons and reports on them. Money stays on the one coupon path:
 *   - pricingService._evaluateCoupon checks campaign, email, expiry, minimum and prices
 *     it from config/qrCoupon.js, at apply AND again when the order is created;
 *   - orderService._applyCoupon spends it with the guarded usageLimit of 1 inside the
 *     order transaction, so two checkouts cannot both use it;
 *   - an unpaid (2 h), cancelled or refunded order gives it back; it still expires at
 *     its original time. An order PLACED before expiry keeps the discount when the payment
 *     lands later (same rule as GTM gift coupons).
 *
 * The code is guessable by design (owner's format), so it is not the protection: the
 * verified-email match is.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import couponRepository from '../repositories/couponRepository.js';
import qrCouponRepository from '../repositories/qrCouponRepository.js';
import userRepository from '../repositories/userRepository.js';
import leadSyncService from './leadSyncService.js';
import { canFollowUp } from './teamLeadService.js';
import { readRegistrations } from './couponFollowUp/couponState.js';
import { holdersFor } from './couponFollowUp/holders.js';
import { optedOutAmong } from './whatsapp/optOutService.js';
import auditLogger from './auditLogger.js';
import { revalidateFrontendTags } from './frontendRevalidator.js';
import { normalizeEmail, toE164India, phoneSearchPattern, escapeRegex } from '../utils/identity.js';
import { formatIsoDateIST } from '../utils/datetime.js';
import { isObjectId } from '../utils/listQuery.js';
import { qrCouponTags } from '../utils/nextTags.js';
import {
  QR_BANDS, QR_PHONE_RULE, QR_RULES, QR_SITE_SOURCES, QR_SOURCES, QR_STATUS, QR_STATUSES, phoneKeyOf, qrLadder, qrSource,
} from '../config/qrCoupon.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });

const NAME_OK = /^[\p{L}\p{M} .'’-]+$/u;
const EMAIL_OK = /^[^\s@<>()",;:\\]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const REQUEST_ID_OK = /^[A-Za-z0-9-]{16,64}$/;
const SLUG_OK = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
// A path on our own site only: "//evil.com" and "/\evil.com" would leave it.
const PATH_OK = /^\/(?![/\\])[A-Za-z0-9/_\-?=&%.]*$/;
// Link previews and crawlers open links too; they are not people scanning.
const BOT_UA = /bot|crawl|spider|slurp|facebookexternalhit|^whatsapp\/|telegram|preview|curl|wget|python|headless/i;

// ── The code ─────────────────────────────────────────────────────────────────

/**
 * First four letters of the name + last two digits of the phone.
 * "Om Raj" → OMRA, "Jo" → JOXX, "José" → JOSE, a name with no A–Z letters → AUTO.
 */
export function codePrefix(name, phone) {
  const letters = String(name).normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '');
  return (letters ? letters.slice(0, 4).padEnd(4, 'X') : 'AUTO') + String(phone).slice(-2);
}

const threeDigits = () => String(crypto.randomInt(1000)).padStart(3, '0');

/** One inbox, one key: Gmail ignores dots and anything after a plus. */
export function emailKeyOf(email) {
  const at = email.lastIndexOf('@');
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.split('+')[0].replace(/\./g, '');
  return `${local}@${domain}`;
}

// ── The public page ──────────────────────────────────────────────────────────

async function campaignOr404(slug) {
  const c = typeof slug === 'string' && SLUG_OK.test(slug) ? await qrCouponRepository.findCampaignBySlug(slug) : null;
  if (!c) throw fail('This offer was not found.', 404);
  return c;
}

function openState(c, now) {
  // No end date: a coupon would have no expiry, so none may be made (going live requires one).
  if (c.status !== QR_STATUS.LIVE || !c.endsAt) return 'closed';
  if (c.startsAt && now < c.startsAt) return 'soon';
  if (now >= c.endsAt) return 'closed';
  return 'open';
}

const isFull = async (c) => await qrCouponRepository.countRegistrations({ campaign: c._id }) >= c.maxCoupons;

/** The cached home page must not wait to show or drop its button. Never fails the caller. */
const refreshHome = () => { revalidateFrontendTags(qrCouponTags()).catch(() => {}); };

/**
 * The offer behind the home page's "Generate coupon" button: the newest one that would
 * give a coupon this minute, or null. Staff can take one off with "Show on the home page".
 */
export async function getHomeOffer(now = new Date()) {
  for (const c of await qrCouponRepository.findHomeCampaigns()) {
    if (openState(c, now) === 'open' && !(await isFull(c))) return { slug: c.slug, endsAt: c.endsAt };
  }
  return null;
}

/** What the page may know. No percentages, no counts, no staff-only name. */
export async function getPublicCampaign(slug, now = new Date()) {
  const c = await campaignOr404(slug);
  const state = openState(c, now);
  return {
    slug: c.slug,
    headline: c.headline || '',
    state: state === 'open' && await isFull(c) ? 'full' : state,
    // Whether scanning the QR comes back to this page (staff can point it elsewhere).
    qrOpensHere: !c.destination,
    minOrder: QR_RULES.minOrder,
    endsAt: c.endsAt,
  };
}

/** The QR was opened: count it (unless a bot) and say where to go. Never fails on the count. */
export async function resolveScan(slug, { source, userAgent = '' } = {}, now = new Date()) {
  const c = await campaignOr404(slug);
  if (userAgent && !BOT_UA.test(userAgent)) {
    await qrCouponRepository.addScan(c._id, formatIsoDateIST(now), qrSource(source))
      .catch((err) => console.error('[qrCoupon] scan not counted:', err.message));
  }
  return { destination: c.destination || `/gift/${c.slug}` };
}

/** Check the form. Pure. */
export function readForm(body) {
  const name = String(body?.name ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) throw fail('Please enter your full name.');
  if (name.length > 60 || !NAME_OK.test(name)) throw fail('Please use only letters and spaces in your name.');

  const phone = toE164India(body?.phone)?.slice(3);
  if (!phone) throw fail('Please enter a valid 10-digit Indian mobile number.');

  const email = normalizeEmail(body?.email);
  if (!email || email.length > 254 || !EMAIL_OK.test(email)) throw fail('Please enter a valid email address.');

  const requestId = String(body?.requestId ?? '');
  if (!REQUEST_ID_OK.test(requestId)) throw fail('Please reload the page and try again.');

  return {
    name, phone, email, emailKey: emailKeyOf(email), requestId,
    source: qrSource(body?.source), promoOptIn: body?.promoOptIn === true,
  };
}

const publicCoupon = (r) => ({ code: r.code, firstName: r.name.split(' ')[0], expiresAt: r.expiresAt });

/*
  One coupon per email and per phone, ever (owner, 2026-12-22), and the person is told
  plainly which one was used. That does reveal it was used, which the owner accepts; it
  never shows the coupon, name, other contact or dates, because the form proves nothing
  about who is typing. The coupon's owner sees it by logging in (getMyCoupon).
*/
const EMAIL_USED = 'This email has already been used to get a coupon. Each email can get only one. If it is yours, log in with it to see your coupon.';
const PHONE_USED = 'This phone number has already been used to get a coupon. Each number can get only one. If it is yours, log in with the email you used to see your coupon.';

/**
 * A coupon runs out when the campaign does (owner, 2026-12-23), but always works for at
 * least 24 hours (owner, 2026-12-31): made at 11:59 PM on the last day, it works until
 * 11:59 PM the next day. Pure.
 */
export const couponExpiry = (endsAt, now) => new Date(
  Math.max(new Date(endsAt).getTime(), now.getTime() + QR_RULES.minValidHours * 60 * 60 * 1000),
);

/**
 * Make this person's coupon. The coupon and the registration are written together, so
 * neither exists without the other, and the unique indexes decide every race.
 */
export async function register(slug, body, now = new Date()) {
  const campaign = await campaignOr404(slug);
  const form = readForm(body);

  // The same submit sent again: same answer, whatever has happened to the campaign since.
  const same = () => qrCouponRepository.findRegistration({
    campaign: campaign._id, emailKey: form.emailKey, phone: form.phone, requestId: form.requestId,
  });
  const before = await same();
  if (before) return publicCoupon(before);

  if (openState(campaign, now) !== 'open') throw fail('This offer is not open right now.', 409);
  const given = await qrCouponRepository.countRegistrations({ campaign: campaign._id });
  if (given >= campaign.maxCoupons) {
    throw fail('All coupons for this offer have been given out.', 409);
  }

  // Fixed now: moving the campaign's end later does not change coupons already given.
  const expiresAt = couponExpiry(campaign.endsAt, now);
  const prefix = codePrefix(form.name, form.phone);
  let registration = null;
  for (let attempt = 0; attempt <= QR_RULES.codeAttempts && !registration; attempt += 1) {
    let code = prefix + threeDigits();
    if (attempt === QR_RULES.codeAttempts) {
      // Unlucky every time: this prefix is crowded. Pick from what is actually free.
      const taken = await qrCouponRepository.takenCodes(prefix);
      const free = Array.from({ length: 1000 }, (_, i) => prefix + String(i).padStart(3, '0')).filter((c) => !taken.has(c));
      if (!free.length) break;
      code = free[crypto.randomInt(free.length)];
    }
    try {
      registration = await issue({ campaign, form, code, expiresAt });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      if (err.keyPattern?.code) continue; // code taken: draw another
      const mine = await same(); // our own twin request won the race
      if (mine) return publicCoupon(mine);
      throw fail(await qrCouponRepository.findRegistration({ emailKey: form.emailKey }) ? EMAIL_USED : PHONE_USED, 409);
    }
  }
  if (!registration) throw fail('We could not make your coupon. Please try again.', 503);

  if (given + 1 >= campaign.maxCoupons) refreshHome(); // that was the last one

  // Sales sees them as an unassigned lead. A CRM hiccup must not cost the customer the coupon.
  await leadSyncService.safeSync(() => leadSyncService.upsertFromQrCoupon({ registration, campaign }));
  return publicCoupon(registration);
}

async function issue({ campaign, form, code, expiresAt }) {
  const session = await mongoose.startSession();
  try {
    let row;
    await session.withTransaction(async () => {
      const coupon = await couponRepository.createInSession({
        code,
        description: `QR campaign: ${campaign.name}`,
        // Priced from config/qrCoupon.js. 0 here, so a server that does not know QR
        // coupons (a rollback) gives nothing rather than something wrong.
        type: 'percentage',
        value: 0,
        minCartValue: QR_RULES.minOrder,
        visibility: 'hidden',
        expiresAt,
        usageLimit: 1,
        qrCampaign: campaign._id,
        qrEmail: form.email,
      }, session);
      row = await qrCouponRepository.createRegistration({
        ...form, phoneKey: phoneKeyOf({ ...form, campaignId: campaign._id }), campaign: campaign._id, code, coupon: coupon._id, expiresAt,
      }, session);
    });
    return row;
  } finally {
    await session.endSession();
  }
}

/**
 * The signed-in customer's own coupon, only once their email is confirmed. Whichever
 * campaign it came from: an email has one coupon in all, and it works the same everywhere.
 */
export async function getMyCoupon(slug, userId) {
  await campaignOr404(slug);
  const user = userId ? await userRepository.getCampaignIdentity(userId) : null;
  if (!user?.isVerified) return null;
  const r = await qrCouponRepository.findRegistration({
    emailKey: emailKeyOf(normalizeEmail(user.email) || '@'), email: normalizeEmail(user.email),
  });
  return r ? publicCoupon(r) : null;
}

const sameName = (a, b) => {
  const plain = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return !!plain(a) && plain(a) === plain(b);
};

/**
 * The signed-in customer's own name, email and phone, to fill in the form. The phone is
 * the account's; failing that, a saved address in their own name. An address for someone
 * else (a gift, a workshop) holds that person's number, so it is never used.
 */
export async function getMyDetails(userId) {
  const user = userId ? await userRepository.getOwnContact(userId) : null;
  if (!user) return null;
  const own = (user.addresses || []).filter((a) => sameName(a.fullName, user.name))
    .sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault));
  const phone = [user.phone, ...own.map((a) => a.phone)].map(toE164India).find(Boolean);
  return { name: user.name || '', email: user.email || '', phone: phone ? phone.slice(3) : '' };
}

// ── Staff: campaigns ─────────────────────────────────────────────────────────

const shapeCampaign = (c) => ({
  id: String(c._id), slug: c.slug, name: c.name, headline: c.headline || '', status: c.status,
  startsAt: c.startsAt, endsAt: c.endsAt, maxCoupons: c.maxCoupons, destination: c.destination || '',
  showOnHome: c.showOnHome !== false,
  createdAt: c.createdAt,
});

const readDate = (v, label) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw fail(`${label} is not a valid date.`);
  return d;
};

function readCampaign(body, existing = null) {
  const out = {};
  if (!existing || body.name !== undefined) {
    out.name = String(body?.name ?? '').trim();
    if (out.name.length < 3 || out.name.length > 80) throw fail('Give the campaign a name (3 to 80 letters).');
  }
  if (body.headline !== undefined) {
    out.headline = String(body.headline ?? '').trim().slice(0, 90);
    if (out.headline.includes('%')) throw fail('Do not show a percentage on the customer page.');
  }
  if (body.startsAt !== undefined) out.startsAt = readDate(body.startsAt, 'Start');
  if (body.endsAt !== undefined) out.endsAt = readDate(body.endsAt, 'End');
  if (body.maxCoupons !== undefined) {
    out.maxCoupons = Number(body.maxCoupons);
    if (!Number.isInteger(out.maxCoupons) || out.maxCoupons < 1 || out.maxCoupons > QR_RULES.highestMaxCoupons) {
      throw fail(`Coupons to give out must be 1 to ${QR_RULES.highestMaxCoupons.toLocaleString('en-IN')}.`);
    }
  }
  if (body.destination !== undefined) {
    out.destination = String(body.destination ?? '').trim() || null;
    if (out.destination && !PATH_OK.test(out.destination)) throw fail('The QR can only open a page on our own site, like /products.');
    if (out.destination?.startsWith('/q/')) throw fail('The QR cannot open another QR link.');
  }
  if (body.showOnHome !== undefined) out.showOnHome = body.showOnHome === true;
  const start = out.startsAt !== undefined ? out.startsAt : existing?.startsAt;
  const end = out.endsAt !== undefined ? out.endsAt : existing?.endsAt;
  if (start && end && end <= start) throw fail('The end must be after the start.');
  return out;
}

/** Live means real customers get real discounts: everything it relies on must be in place. */
async function assertCanGoLive(c, now) {
  if (!c.endsAt) throw fail('Set an end date before going live.');
  if (c.endsAt <= now) throw fail('The end date has passed. Set a new one first.');
  const missing = await qrCouponRepository.missingIndexes();
  if (missing.length) {
    console.error('[qrCoupon] cannot go live, missing unique indexes:', missing.join('; '));
    throw fail('The database is not prepared for QR coupons yet. Ask the developer to run create-qr-coupon-indexes.', 409);
  }
}

export async function createCampaign(actor, body, req = null) {
  const slug = String(body?.slug ?? '').trim().toLowerCase();
  if (!SLUG_OK.test(slug)) throw fail('The link name needs 3 to 40 small letters, numbers or dashes, like new-year.');
  const data = readCampaign(body || {});
  let c;
  try {
    c = await qrCouponRepository.createCampaign({ ...data, slug, createdBy: actor._id, updatedBy: actor._id });
  } catch (err) {
    if (err?.code === 11000) throw fail('That link name is already used. Choose another.', 409);
    throw err;
  }
  if (req) auditLogger.logAction(req, 'CREATE', 'QrCampaign', String(c._id), { slug });
  return shapeCampaign(c);
}

async function campaignById(id) {
  const c = isObjectId(String(id)) ? await qrCouponRepository.findCampaign(id) : null;
  if (!c) throw fail('Campaign not found.', 404);
  return c;
}

export async function updateCampaign(actor, id, body, req = null, now = new Date()) {
  const existing = await campaignById(id);
  const data = readCampaign(body || {}, existing);
  if (body?.status !== undefined) {
    if (!QR_STATUSES.includes(body.status)) throw fail('Unknown status.');
    if (body.status === QR_STATUS.DRAFT && existing.status !== QR_STATUS.DRAFT) throw fail('Pause or stop it instead.');
    data.status = body.status;
  }
  const next = { ...existing, ...data };
  if (next.status === QR_STATUS.LIVE && (existing.status !== QR_STATUS.LIVE || data.endsAt !== undefined)) await assertCanGoLive(next, now);
  const c = await qrCouponRepository.updateCampaign(existing._id, { ...data, updatedBy: actor._id });
  refreshHome();
  if (req) auditLogger.logAction(req, 'UPDATE', 'QrCampaign', String(c._id), { slug: c.slug, changed: Object.keys(data), status: c.status });
  return shapeCampaign(c);
}

export async function listCampaigns() {
  return {
    campaigns: (await qrCouponRepository.findCampaigns()).map(shapeCampaign),
    // Places to post a QR. Our own site's two are only seen in the results.
    sources: Object.entries(QR_SOURCES).filter(([key]) => !QR_SITE_SOURCES.includes(key)).map(([key, label]) => ({ key, label })),
    rules: {
      minOrder: QR_RULES.minOrder, topOrder: QR_RULES.topOrder,
      phoneRule: QR_PHONE_RULE, highestDiscount: Math.max(...qrLadder().tiers.map((t) => t.maxDiscount)),
      bands: QR_BANDS, defaultMaxCoupons: QR_RULES.defaultMaxCoupons,
    },
  };
}

// ── Staff: results ───────────────────────────────────────────────────────────

/** Scans → coupons → paid orders, per source and in total. */
export async function campaignSummary(id) {
  const c = await campaignById(id);
  const [scans, regs] = await Promise.all([
    qrCouponRepository.scansBySource(c._id), qrCouponRepository.registrationsBySource(c._id),
  ]);
  const zero = () => ({ scans: 0, coupons: 0, purchases: 0, revenue: 0, discount: 0 });
  const by = new Map(Object.keys(QR_SOURCES).map((k) => [k, zero()]));
  for (const { _id, ...n } of [...scans, ...regs]) Object.assign(by.get(qrSource(_id)), n);
  const total = zero();
  for (const row of by.values()) for (const k of Object.keys(total)) total[k] += row[k];
  return {
    campaign: shapeCampaign(c),
    total,
    sources: [...by].map(([key, n]) => ({ key, label: QR_SOURCES[key], ...n })),
  };
}

/** Which people the list shows. Default (and what an older app gets): everyone. */
const PEOPLE_VIEWS = {
  to_follow_up: (r) => r.followUp.state === 'free',
  following: (r) => r.followUp.state === 'held',
  not_bought: (r) => r.followUp.state !== 'bought',
  bought: (r) => r.followUp.state === 'bought',
};
/** A view reads at most this many people per request, then hands back a cursor to go on. */
const SCAN_SIZE = 100;
const SCAN_ROUNDS = 5;

/** One batch of registrations as the staff list shows them: six reads, whatever its size. */
async function shapeRegistrations(rows, campaign, actor, now) {
  const states = await readRegistrations(rows, now);
  const [holders, stopped] = await Promise.all([
    holdersFor(rows.map((r) => ({
      key: String(r._id), ref: r._id, email: r.email, phone: r.phone, since: r.createdAt, status: states.get(String(r._id)).status,
    })), actor?._id, now),
    optedOutAmong(rows.map((r) => `+91${r.phone}`)),
  ]);
  return rows.map((r) => ({
    id: String(r._id), name: r.name, phone: r.phone, email: r.email, code: r.code,
    createdAt: r.createdAt, expiresAt: r.expiresAt, promoOptIn: r.promoOptIn,
    source: r.source, sourceLabel: QR_SOURCES[qrSource(r.source)], campaign: campaign.name,
    ...states.get(String(r._id)),
    followUp: holders.get(String(r._id)),
    noMessages: stopped.has(`+91${r.phone}`), // replied STOP on WhatsApp
  }));
}

/** Everyone who registered, newest first, one keyset page at a time. */
export async function listRegistrations(id, { cursor = null, search = '', show = '', actor = null } = {}, now = new Date()) {
  const c = await campaignById(id);
  const query = { campaign: c._id };
  if (cursor && isObjectId(cursor)) query._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  const q = String(search || '').trim().slice(0, 60);
  if (q) {
    const text = { $regex: escapeRegex(q), $options: 'i' };
    const phone = phoneSearchPattern(q);
    query.$or = [{ name: text }, { email: text }, { code: text }, ...(phone ? [{ phone: { $regex: phone } }] : [])];
  }
  const canPick = canFollowUp(actor);
  const keep = Object.hasOwn(PEOPLE_VIEWS, show) ? PEOPLE_VIEWS[show] : null;
  if (!keep) {
    const rows = await qrCouponRepository.pageRegistrations(query, QR_RULES.pageSize);
    const page = rows.slice(0, QR_RULES.pageSize);
    return {
      canPick, registrations: await shapeRegistrations(page, c, actor, now),
      nextCursor: rows.length > page.length ? String(page[page.length - 1]._id) : null,
    };
  }
  // Who follows up and who bought live on leads and orders, so a view is filtered after
  // reading. The cursor is the last person LOOKED AT, so nobody is skipped or repeated.
  const found = [];
  for (let round = 0; round < SCAN_ROUNDS; round += 1) {
    const rows = await qrCouponRepository.pageRegistrations(query, SCAN_SIZE);
    const batch = rows.slice(0, SCAN_SIZE);
    for (const r of await shapeRegistrations(batch, c, actor, now)) {
      if (!keep(r)) continue;
      if (found.length === QR_RULES.pageSize) return { canPick, registrations: found, nextCursor: found[found.length - 1].id };
      found.push(r);
    }
    if (rows.length <= SCAN_SIZE) return { canPick, registrations: found, nextCursor: null };
    query._id = { $lt: batch[batch.length - 1]._id };
  }
  return { canPick, registrations: found, nextCursor: String(query._id.$lt) };
}
