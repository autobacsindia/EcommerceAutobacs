/**
 * The REAL GST invoice for a dispatched order (owner, 2026-12-03).
 *
 * The legal seller is Roavion Automotive Pvt. Ltd. The website does not issue tax
 * invoices: Accounts makes the invoice by hand in Zoho after dispatch, uploads the
 * PDF here with its invoice number and date, and sends it to the customer. The
 * customer can then download it from their order page.
 *
 * Rules:
 *   - Accounts and the admin only (every call checks; the route only requires staff).
 *   - Only after dispatch (status shipped / delivered / returned).
 *   - A PDF only, decided from the BYTES, at most GST_INVOICE_MAX_BYTES. Stored in
 *     the PRIVATE store; read back through our own routes, never a public link.
 *   - Replacing the file is allowed, needs an explicit `replace`, and is logged.
 *     The wrong file is deleted, so a wrong customer's invoice does not linger.
 *   - Sending is idempotent: the panel sends the send count it saw, and one
 *     conditional $inc claims the next send, so a double click is ONE email. A
 *     second email (re-send) needs `confirmResend` and is logged. The worker marks
 *     each send delivered once, so a BullMQ retry never emails twice.
 *   - A customer reads only their OWN order's invoice; anything else is 404.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import emailHandler from './emailHandler.js';
import { emailTrack } from './customerMessageLog.js';
import gstInvoiceRepository from '../repositories/gstInvoiceRepository.js';
import { putPrivateAsset, deletePrivateAsset, readPrivateAsset } from './storage/privateUploads.js';
import { detectKind, KIND } from './storage/contentSniff.js';
import { providerOf, r2PrivateUrl } from './storage/privateAssetUrl.js';
import { getNotificationsQueue } from '../queue/queues.js';
import { keysetPage, plainQuery } from '../utils/listQuery.js';
import { gstInvoiceEmail } from '../utils/gstInvoiceEmail.js';
import { STAFF_TEAMS } from '../config/staff.js';
import {
  DISPATCHED_STATUSES, GST_INVOICE_FOLDER, GST_INVOICE_MAX_BYTES, GST_INVOICE_NUMBER_MAX,
  GST_INVOICE_PAGE_SIZE, GST_INVOICE_SELLER, gstInvoiceWaitingQuery,
} from '../config/gstInvoice.js';

export const GST_INVOICE_JOB = 'send-gst-invoice';
const COUNT_CAP = 500;

/**
 * A claimed send with no outcome after this long is treated as failed, so the
 * panel never says "Sending…" forever (worker down, job lost). The queue's own
 * retries finish in ~8 minutes. Sending again is safe: only the newest claim
 * ever emails (see deliver).
 */
export const SEND_STALE_MS = 15 * 60 * 1000;

/**
 * Provider errors a retry minutes later cannot fix: stop at once and show the
 * reason. TM_5001 = the ZeptoMail account is out of credits (seen 2026-12-03).
 */
const PERMANENT_EMAIL_CODES = new Map([
  ['TM_5001', 'Our email account (ZeptoMail) has run out of sending credits. Ask the admin to top up ZeptoMail, then send again.'],
]);
const STALE_REASON = 'The email was not sent in time (the send queue did not finish it). Send it again.';

const REQUESTED = new Set(['send_requested', 'resend_requested']);
const OUTCOMES = new Set(['send_failed', 'sent']);

const fail = (message, status, extra = {}) => Object.assign(new AppError(message, status, { expose: true }), extra);
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[a-f\d]{24}$/i.test(v);

// ── Who ───────────────────────────────────────────────────────────────────────

const isAdmin = (u) => u?.role === 'admin';
const isAccounts = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.ACCOUNTS;
export const mayManage = (u) => isAdmin(u) || isAccounts(u);
const roleOf = (u) => (isAdmin(u) ? 'admin' : 'accounts');

// ── Order facts ───────────────────────────────────────────────────────────────

/** "AB-1A2B3C4D": the order ID the customer sees everywhere. */
export const orderRef = (order) => `AB-${idOf(order).slice(-8).toUpperCase()}`;

export const isDispatched = (order) => DISPATCHED_STATUSES.includes(order?.status);

/** When the order first left: the earliest parcel, else the order's own shipped stamps. */
export function dispatchedAt(order) {
  const dates = [
    ...(order?.shipments || []).map((s) => s?.shippedAt),
    order?.fulfillmentMetrics?.shippedAt,
    ...(order?.statusHistory || []).filter((h) => h?.status === 'shipped').map((h) => h.timestamp),
  ].filter(Boolean).map((d) => new Date(d)).filter((d) => !Number.isNaN(d.getTime()));
  if (!dates.length) return null;
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}

const customerEmail = (order) => (order?.user && typeof order.user === 'object' ? order.user.email : '') || order?.guestEmail || '';

// ── Cleaning input ───────────────────────────────────────────────────────────

const IST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const istDay = (d) => IST_DAY.format(d);

/** The Zoho invoice number: required, printable, short. */
export function cleanNumber(v) {
  if (v != null && typeof v !== 'string') throw fail('Type the invoice number from Zoho.', 400);
  // eslint-disable-next-line no-control-regex
  const s = String(v ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) throw fail('Type the invoice number from Zoho.', 400);
  if (s.length > GST_INVOICE_NUMBER_MAX) throw fail(`Keep the invoice number under ${GST_INVOICE_NUMBER_MAX} characters.`, 400);
  if (!/^[A-Za-z0-9][A-Za-z0-9 /_.#-]*$/.test(s)) throw fail('The invoice number can have letters, digits, spaces and - / _ . # only.', 400);
  return s;
}

/** The invoice date (YYYY-MM-DD): a real day, not before the order, not in the future. */
export function cleanDate(v, order, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim());
  const day = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === m[0] ? m[0] : null;
  if (!day) throw fail('Pick the invoice date.', 400);
  if (day > istDay(now)) throw fail('The invoice date cannot be in the future.', 400);
  if (order?.createdAt && day < istDay(new Date(order.createdAt))) throw fail('The invoice date cannot be before the order was placed.', 400);
  return day;
}

/** The uploaded file: one PDF (by its bytes), within the size limit. */
export function checkPdf(file) {
  if (!file?.buffer?.length) throw fail('Attach the invoice PDF.', 400);
  if (file.buffer.length > GST_INVOICE_MAX_BYTES) {
    throw fail(`The PDF is too large (${Math.round(GST_INVOICE_MAX_BYTES / (1024 * 1024))} MB maximum).`, 400);
  }
  if (detectKind(file.buffer) !== KIND.PDF) throw fail('Only a PDF can be uploaded. Download the invoice from Zoho as a PDF and try again.', 400);
  return file;
}

const truthy = (v) => v === true || v === 'true' || v === '1';
const cleanNote = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);

// ── Shapes ───────────────────────────────────────────────────────────────────

const entry = (actor, action, extra = {}) => ({
  at: new Date(), by: actor?._id || null, byName: actor?.name || (actor ? '' : 'System'), action, ...extra,
});

/**
 * Where the NEWEST claimed send stands: 'idle' (none waiting), 'sending', or
 * 'failed' (nothing will retry it; Accounts must send again).
 * Orders from before `lastError` existed fall back to the history: the newest
 * request/outcome line being send_failed means it failed.
 */
export function sendStatus(gi = {}, now = new Date()) {
  const sendNo = gi.sendCount || 0;
  if (!sendNo || (gi.deliveredSends || []).includes(sendNo)) return { state: 'idle', reason: null };
  const err = gi.lastError?.sendNo === sendNo ? gi.lastError : null;
  if (err?.final) return { state: 'failed', reason: err.reason || 'The email did not go through.' };
  const lines = gi.history || [];
  let newest = null; let requestedAt = null;
  for (let i = lines.length - 1; i >= 0 && (!newest || !requestedAt); i -= 1) {
    if (!newest && (REQUESTED.has(lines[i].action) || OUTCOMES.has(lines[i].action))) newest = lines[i];
    if (!requestedAt && REQUESTED.has(lines[i].action)) requestedAt = lines[i].at;
  }
  if (!err && newest?.action === 'send_failed') {
    const known = [...PERMANENT_EMAIL_CODES.keys()].find((c) => String(newest.note || '').includes(c));
    return { state: 'failed', reason: known ? PERMANENT_EMAIL_CODES.get(known) : newest.note || 'The email did not go through.' };
  }
  if (requestedAt && now - new Date(requestedAt) > SEND_STALE_MS) return { state: 'failed', reason: err?.reason || STALE_REASON };
  return { state: 'sending', reason: err?.reason || null };
}

/** What the panel shows. Staff only. */
export function shape(order, now = new Date()) {
  const gi = order?.gstInvoice || {};
  const uploaded = Boolean(gi.uploadedAt);
  const delivered = gi.deliveredSends || [];
  const sendCount = gi.sendCount || 0;
  const history = (gi.history || []).slice(-30).reverse().map((h) => ({
    at: h.at, byName: h.byName || '', action: h.action, number: h.number || '', date: h.date || '', version: h.version ?? null, note: h.note || '',
  }));
  const send = sendStatus(gi, now);
  return {
    orderId: idOf(order),
    orderRef: orderRef(order),
    status: order.status,
    dispatched: isDispatched(order),
    dispatchedAt: dispatchedAt(order),
    customerEmail: customerEmail(order),
    uploaded,
    number: uploaded ? gi.number : '',
    date: uploaded ? gi.date : '',
    fileName: uploaded ? gi.file?.name || '' : '',
    bytes: uploaded ? gi.file?.bytes || 0 : 0,
    version: uploaded ? gi.version || 1 : 0,
    uploadedByName: uploaded ? gi.uploadedByName || '' : '',
    uploadedAt: uploaded ? gi.uploadedAt : null,
    sendCount,
    sentCount: delivered.length,
    // The newest claimed send: queued/retrying (`sending`), or given up (`lastSendFailed`).
    sending: send.state === 'sending',
    lastSendFailed: send.state === 'failed',
    // Why: the final error when failed, the latest error while it is still retrying.
    sendError: send.reason,
    lastSentAt: gi.lastSentAt || null,
    lastSentTo: gi.lastSentTo || '',
    // The customer has an older file than the one now uploaded.
    sentFileIsOld: Boolean(gi.lastSentAt) && (gi.lastSentVersion || 1) !== (gi.version || 1),
    history,
  };
}

/** What a customer's order page gets: the number and date, nothing about staff or storage. */
export function customerSummary(order) {
  const gi = order?.gstInvoice;
  if (!gi?.uploadedAt) return null;
  return { number: gi.number, date: gi.date };
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function loadForStaff(actor, orderId) {
  if (!mayManage(actor)) throw fail('Only Accounts and the admin can manage GST invoices.', 403);
  if (!isId(String(orderId ?? ''))) throw fail('Order not found.', 404);
  const order = await gstInvoiceRepository.findForStaff(orderId);
  if (!order) throw fail('Order not found.', 404);
  return order;
}

const fetchUrl = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Invoice fetch failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

const removeFile = (file) => deletePrivateAsset({ publicId: file?.publicId, provider: file?.provider, resourceType: 'raw' })
  .catch((err) => { console.error('[GstInvoice] file clean-up failed:', err.message); return false; });

// ── Staff actions ────────────────────────────────────────────────────────────

export async function getState(actor, orderId) {
  return shape(await loadForStaff(actor, orderId));
}

/**
 * Upload the invoice, replace it (`replace: true`), or correct the number/date
 * of the uploaded one (`replace: true`, no file).
 *
 * @param {object} body { number, date, replace?, version?, note? }
 * @param {object} [file] multer file (field `invoice`)
 */
export async function upload(actor, orderId, body = {}, file = null, req = null) {
  const order = await loadForStaff(actor, orderId);
  if (!isDispatched(order)) {
    throw fail('This order has not been dispatched yet. Upload the GST invoice after it ships.', 409);
  }
  const gi = order.gstInvoice || {};
  const existing = Boolean(gi.uploadedAt);
  const replacing = truthy(body.replace);
  if (existing && !replacing) {
    throw fail('An invoice is already uploaded for this order. Use "Replace" to change it.', 409, { code: 'already_uploaded' });
  }
  if (!existing && !file?.buffer?.length) throw fail('Attach the invoice PDF.', 400);
  // The panel sends the version it showed: a replace over someone else's newer upload is refused.
  if (existing && body.version != null && Number(body.version) !== (gi.version || 1)) {
    throw fail('Someone has just changed this invoice. Refresh to see the latest, then try again.', 409);
  }

  const number = cleanNumber(body.number);
  const date = cleanDate(body.date, order);
  const note = cleanNote(body.note);
  const pdf = file?.buffer?.length ? checkPdf(file) : null;
  if (existing && !pdf && number === gi.number && date === gi.date) {
    throw fail('Nothing changed. Attach the corrected PDF or change the number or date.', 400);
  }

  const prevVersion = existing ? gi.version || 1 : null;
  const version = existing ? prevVersion + (pdf ? 1 : 0) : 1;
  const now = new Date();

  let stored = null;
  if (pdf) {
    const ref = await putPrivateAsset({
      buffer: pdf.buffer,
      folder: GST_INVOICE_FOLDER,
      basename: `gst-${idOf(order)}-v${version}-${crypto.randomBytes(6).toString('hex')}.pdf`,
      contentType: 'application/pdf',
      cloudinaryPrivate: true,
    });
    stored = {
      publicId: ref.publicId, provider: ref.provider, url: ref.url || '', bytes: ref.bytes,
      name: `GST-invoice-${number.replace(/[^\w.-]+/g, '_')}.pdf`,
    };
  }

  const action = !existing ? 'uploaded' : pdf ? 'replaced' : 'details_changed';
  const set = {
    'gstInvoice.number': number,
    'gstInvoice.date': date,
    'gstInvoice.version': version,
    'gstInvoice.uploadedBy': actor._id,
    'gstInvoice.uploadedByName': actor.name || '',
    'gstInvoice.uploadedAt': now,
    ...(stored ? { 'gstInvoice.file': stored } : {}),
    ...(!existing ? { 'gstInvoice.sendCount': 0 } : {}),
  };
  if (!stored && existing) set['gstInvoice.file.name'] = `GST-invoice-${number.replace(/[^\w.-]+/g, '_')}.pdf`;
  const ok = await gstInvoiceRepository.writeFile(order._id, prevVersion, set, [entry(actor, action, { number, date, version, note })]);
  if (!ok) {
    if (stored) await removeFile(stored);
    throw fail('Someone has just changed this invoice. Refresh to see the latest, then try again.', 409);
  }
  // The wrong file goes: an invoice for the wrong customer must not linger in storage.
  if (stored && existing && gi.file?.publicId) await removeFile(gi.file);

  auditLogger.logAction(req, existing ? 'UPDATE' : 'CREATE', 'OrderGstInvoice', order._id, {
    action, number, date, version, role: roleOf(actor),
    ...(existing ? { previousNumber: gi.number, previousDate: gi.date, previousVersion: prevVersion, replacedFile: pdf ? gi.file?.publicId || null : null } : {}),
    ...(note ? { note } : {}),
  });
  return getState(actor, order._id);
}

/** The PDF for the panel (accounts / admin). */
export async function staffFile(actor, orderId) {
  const order = await loadForStaff(actor, orderId);
  const gi = order.gstInvoice;
  if (!gi?.uploadedAt || !gi.file?.publicId) throw fail('No GST invoice is uploaded for this order yet.', 404);
  return { buffer: await readPrivateAsset(gi.file, fetchUrl), name: gi.file.name || `GST-invoice-${orderRef(order)}.pdf` };
}

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

async function enqueue(orderId, sendNo) {
  if (!queueConfigured()) return false;
  try {
    await getNotificationsQueue().add(GST_INVOICE_JOB, { orderId: String(orderId), sendNo }, {
      jobId: `gst-invoice|${orderId}|${sendNo}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
    });
    return true;
  } catch (err) {
    console.error(`[GstInvoice] could not queue send ${sendNo} for ${orderId}: ${err.message}`);
    return false;
  }
}

/**
 * Email the uploaded invoice to the customer.
 *
 * @param {object} body
 * @param {number} body.expectedSends  the send count the panel showed (0 for the first send)
 * @param {boolean} [body.confirmResend] required when the customer already got one
 * @returns {Promise<{ invoice: object, duplicate?: boolean, queued?: boolean }>}
 */
export async function send(actor, orderId, body = {}, req = null) {
  const order = await loadForStaff(actor, orderId);
  const gi = order.gstInvoice || {};
  if (!gi.uploadedAt) throw fail('Upload the GST invoice before sending it.', 409);
  const to = customerEmail(order);
  if (!to) throw fail('This order has no customer email. Send the invoice by hand (WhatsApp) instead.', 409);

  const expected = Number(body.expectedSends);
  if (!Number.isInteger(expected) || expected < 0) throw fail('Refresh the order and try again.', 400);
  const count = gi.sendCount || 0;
  // Already claimed by an earlier click (a double click, or a retry of this request): one email.
  if (count > expected) return { duplicate: true, invoice: shape(order) };
  if (count < expected) throw fail('Refresh the order and try again.', 409);

  const delivered = (gi.deliveredSends || []).length;
  // An earlier send is still queued or retrying: a second one now would be a second email.
  const state = shape(order);
  if (state.sending) throw fail('This invoice is being sent right now. Wait a minute and refresh.', 409, { code: 'sending' });
  const resend = delivered > 0;
  if (resend && !truthy(body.confirmResend)) {
    throw fail(`The customer was already sent this invoice${gi.lastSentAt ? ` on ${new Date(gi.lastSentAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. Confirm to send it again.`, 409, { code: 'confirm_resend' });
  }

  const note = cleanNote(body.note);
  const sendNo = count + 1;
  const claimed = await gstInvoiceRepository.claimSend(order._id, count, gi.version || 1, entry(actor, resend ? 'resend_requested' : 'send_requested', { number: gi.number, version: gi.version || 1, note }));
  if (!claimed) {
    const fresh = await gstInvoiceRepository.findForStaff(order._id);
    if ((fresh?.gstInvoice?.sendCount || 0) > count) return { duplicate: true, invoice: shape(fresh) };
    throw fail('Someone has just changed this invoice. Refresh to see the latest, then try again.', 409);
  }
  auditLogger.logAction(req, resend ? 'RESEND' : 'SEND', 'OrderGstInvoice', order._id, {
    sendNo, number: gi.number, version: gi.version || 1, to, role: roleOf(actor), ...(note ? { note } : {}),
  });

  const queued = await enqueue(order._id, sendNo);
  if (!queued) {
    // No queue (local dev, or Redis down): send now, so the click is never silently dropped.
    try {
      await deliver(String(order._id), sendNo);
    } catch (err) {
      console.error(`[GstInvoice] inline send ${sendNo} for ${order._id} failed: ${err.message}`);
    }
  }
  const after = await gstInvoiceRepository.findForStaff(order._id);
  return { queued, invoice: shape(after) };
}

/**
 * The notification worker's job: send claim `sendNo` once.
 * @returns {Promise<{status: 'sent'|'skipped'|'not-found'|'no-recipient'}>}
 */
export async function deliver(orderId, sendNo, { finalAttempt = true } = {}) {
  const order = await gstInvoiceRepository.findForStaff(orderId);
  const gi = order?.gstInvoice;
  if (!gi?.uploadedAt || !gi.file?.publicId) return { status: 'not-found' };
  if ((gi.deliveredSends || []).includes(sendNo)) return { status: 'skipped' };
  if (sendNo > (gi.sendCount || 0)) return { status: 'skipped' };
  // Accounts sent again after this one failed: only the newest claim emails, so
  // an older job still retrying can never become a second email.
  if (sendNo < (gi.sendCount || 0)) return { status: 'superseded' };
  const to = customerEmail(order);
  if (!to) return { status: 'no-recipient' };

  const buffer = await readPrivateAsset(gi.file, fetchUrl);
  const { subject, text, html } = gstInvoiceEmail({
    orderRef: orderRef(order),
    customerName: order.shippingAddress?.fullName || (typeof order.user === 'object' ? order.user?.name : '') || '',
    invoiceNumber: gi.number,
    invoiceDate: gi.date,
    seller: GST_INVOICE_SELLER,
  });
  const result = await emailHandler.sendEmail({
    to, subject, text, html,
    attachments: [{ Name: gi.file.name || `GST-invoice-${orderRef(order)}.pdf`, Content: buffer.toString('base64'), ContentType: 'application/pdf' }],
    // One history row per send (Accounts may send a corrected invoice again).
    track: emailTrack('gst_invoice_sent', { order, user: typeof order.user === 'object' ? order.user : null, key: `gst:${sendNo}` }),
  });
  if (!result?.success) {
    const code = result?.providerErrorCode ? String(result.providerErrorCode) : '';
    const raw = String(result?.error || 'email failed').slice(0, 300);
    const permanent = PERMANENT_EMAIL_CODES.has(code) || result?.retryable !== true;
    const final = finalAttempt || permanent;
    const reason = PERMANENT_EMAIL_CODES.get(code) || `The email did not go through: ${raw}`;
    // One history line per send, when it has really failed, not one per retry.
    await gstInvoiceRepository.recordSendError(order._id, sendNo, { at: new Date(), code, reason, final },
      final ? entry(null, 'send_failed', { number: gi.number, version: gi.version || 1, note: reason }) : null)
      .catch((err) => console.error(`[GstInvoice] could not record failed send ${sendNo} for ${orderId}: ${err.message}`));
    // `permanent`: the worker stops retrying (a retry minutes later cannot fix it).
    throw Object.assign(new Error(`GST invoice email failed for ${orderId} (send ${sendNo}): ${raw}`), { permanent });
  }
  await gstInvoiceRepository.markDelivered(order._id, sendNo, { to, version: gi.version || 1, at: new Date() },
    entry(null, 'sent', { number: gi.number, version: gi.version || 1, note: to }));
  // "Your GST invoice has been emailed" on WhatsApp — only once the email really went,
  // since the message says so. Its own job and key (one per send), never thrown.
  try {
    const { enqueueOrderWhatsApp } = await import('./whatsapp/orderWhatsAppService.js');
    enqueueOrderWhatsApp(order._id, 'invoice_ready', { occurrence: sendNo, detail: gi.number });
  } catch (err) {
    console.error(`[GstInvoice] could not queue the WhatsApp note for ${orderId}: ${err.message}`);
  }
  return { status: 'sent' };
}

// ── The Accounts list ────────────────────────────────────────────────────────

export const PENDING_SORTS = Object.freeze({ recent: { field: 'createdAt', dir: -1, type: 'date' } });
export const PENDING_SHOWS = Object.freeze(['missing', 'unsent']);

/** `show`: missing (default: dispatched, no invoice) | unsent (uploaded, email never delivered — failed, queued or not asked yet). */
export function pendingQuery(show) {
  const waiting = gstInvoiceWaitingQuery();
  if (show === 'unsent') return { ...waiting, 'gstInvoice.uploadedAt': { $type: 'date' }, 'gstInvoice.lastSentAt': { $exists: false } };
  return waiting;
}

/**
 * The email side of an uploaded invoice, for the Accounts list. Uploading is
 * Accounts' step (hot soup clears on it); the email is separate, so a failed
 * send (e.g. ZeptoMail out of credit) shows here with its reason and a
 * "Send again" button instead of keeping the job "hot".
 * `sendCount` is what the panel echoes back as `expectedSends`, so a double
 * click is still one email.
 */
function emailState(o) {
  const gi = o.gstInvoice || {};
  if (!gi.uploadedAt) return {};
  const send = sendStatus(gi);
  return {
    sendCount: gi.sendCount || 0,
    sentCount: (gi.deliveredSends || []).length,
    sending: send.state === 'sending',
    lastSendFailed: send.state === 'failed',
    sendError: send.reason,
    hasEmail: Boolean(customerEmail(o)),
  };
}

export async function pending(actor, params = {}) {
  if (!mayManage(actor)) throw fail('Only Accounts and the admin can manage GST invoices.', 403);
  const f = plainQuery(params);
  const show = PENDING_SHOWS.includes(f.show) ? f.show : 'missing';
  const { items, ...page } = await keysetPage({
    query: pendingQuery(show), sorts: PENDING_SORTS, sortName: 'recent', cursor: f.cursor, pageSize: GST_INVOICE_PAGE_SIZE,
    find: gstInvoiceRepository.page, count: (q) => gstInvoiceRepository.count(q, COUNT_CAP),
  });
  return {
    ...page,
    show,
    orders: items.map((o) => ({
      orderId: idOf(o),
      orderRef: orderRef(o),
      status: o.status,
      customer: o.shippingAddress?.fullName || (typeof o.user === 'object' ? o.user?.name : '') || '',
      total: o.totalAmount ?? null,
      placedAt: o.createdAt,
      dispatchedAt: dispatchedAt(o),
      number: o.gstInvoice?.number || '',
      ...emailState(o),
    })),
  };
}

// ── Customer ─────────────────────────────────────────────────────────────────

/** The customer's own invoice. Not theirs, or not uploaded → 404 (never says which). */
export async function customerFile(user, orderId) {
  if (!user?._id || !isId(String(orderId ?? ''))) throw fail('Invoice not found.', 404);
  const order = await gstInvoiceRepository.findOwnWithInvoice(orderId, user._id);
  if (!order?.gstInvoice?.file?.publicId) throw fail('Invoice not found.', 404);
  return { buffer: await readPrivateAsset(order.gstInvoice.file, fetchUrl), name: order.gstInvoice.file.name || 'GST-invoice.pdf' };
}

/** How long the app's download link works. Long enough to open, short enough not to share. */
export const CUSTOMER_LINK_TTL_SECONDS = 300;

/**
 * A short-lived private link to the customer's own invoice, for the phone app
 * (it opens the PDF in the system browser, which does not carry the app's login).
 * Same checks as customerFile. Cloudinary-era files have no signed link → 409.
 */
export async function customerLink(user, orderId) {
  if (!user?._id || !isId(String(orderId ?? ''))) throw fail('Invoice not found.', 404);
  const order = await gstInvoiceRepository.findOwnWithInvoice(orderId, user._id);
  const file = order?.gstInvoice?.file;
  if (!file?.publicId) throw fail('Invoice not found.', 404);
  if (providerOf(file) !== 'r2') throw fail('Download this invoice from your order page on the website.', 409);
  const url = await r2PrivateUrl({
    key: file.publicId, ttlSeconds: CUSTOMER_LINK_TTL_SECONDS, downloadAs: file.name || 'GST-invoice.pdf', contentType: 'application/pdf',
  });
  if (!url) throw fail('Could not prepare the download. Please try again.', 503);
  return { url, expiresIn: CUSTOMER_LINK_TTL_SECONDS };
}

export default {
  customerLink,
  mayManage, getState, upload, staffFile, send, deliver, pending, customerFile, customerSummary, shape,
};
