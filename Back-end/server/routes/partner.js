/**
 * Autobacs Partner — the SUPPLIER-facing API, mounted at /api/v1/partner.
 * Contract + safety rules: docs/ADR-supplier-portal.md.
 *
 * Auth: `Authorization: Bearer <supplier token>` only (middleware/supplierAuth.js);
 * a cookie is never read here. CSRF: the global csrfProtection lets a Bearer
 * write through; the signed-out writes (signup/login/forgot/reset) need the
 * double-submit token like every other public write — the app does what the
 * Roavion app does (GET /api/v1/csrf-token, then send X-XSRF-TOKEN on writes).
 * Nothing about CSRF for cookie clients changes.
 *
 * Every response body is built by utils/supplierPortalView.js (allow-list).
 * Errors: `{ success: false, message, code, ...extra }`; auth failure is never 200.
 */
import express from 'express';
import multer from 'multer';
import asyncHandler from '../middleware/asyncHandler.js';
import { rateLimit } from '../middleware/rate-limit/index.js';
import { getClientIp } from '../middleware/rate-limit/clientIp.js';
import { protectSupplier, requireSupplierRole, requireSupplierStatus } from '../middleware/supplierAuth.js';
import { attachmentSizeGuard } from '../middleware/uploadMiddleware.js';
import { MAX_ATTACHMENT_BYTES, mb } from '../config/attachments.js';
import { MAX_LISTING_IMAGES } from '../config/supplierPortal.js';
import supplierAccounts, { SUPPLIER_ACCOUNT_STATUS as S } from '../repositories/supplierAccountRepository.js';
import { PartnerError } from '../services/supplierPortal/errors.js';
import * as auth from '../services/supplierPortal/auth.js';
import * as profile from '../services/supplierPortal/profile.js';
import * as listings from '../services/supplierPortal/listings.js';
import * as enquiries from '../services/supplierPortal/enquiries.js';
import * as payments from '../services/supplierPortal/payments.js';
import * as notifications from '../services/supplierPortal/notifications.js';
import * as push from '../services/supplierPortal/push.js';
import * as stock from '../services/supplierPortal/stock.js';
import * as dashboard from '../services/supplierPortal/dashboard.js';
import * as expenses from '../services/supplierPortal/expenses.js';
import * as reports from '../services/supplierPortal/reports.js';
import * as labels from '../services/supplierPortal/labels.js';
import * as godowns from '../services/supplierPortal/godowns.js';
import * as stockTakes from '../services/supplierPortal/stockTakes.js';
import * as statements from '../services/supplierPortal/statement.js';
import { sales as salesInsights } from '../services/supplierPortal/salesInsights.js';
import * as serials from '../services/supplierPortal/serials.js';
import { importCsv } from '../services/supplierPortal/csvImport.js';
import partnerShop from './partnerShop.js';

const router = express.Router();

// Never cache a supplier response anywhere (per-user data behind a Bearer token).
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

// ── rate limits (real client IP: cf-connecting-ip) ───────────────────────────
const ip = (req) => getClientIp(req) || 'unknown';
const emailOf = (req) => String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
const MIN = 60 * 1000;
const limits = {
  general: rateLimit({ windowMs: MIN, max: 120, message: 'Too many requests. Please slow down.', keyGenerator: (req) => `partner:general:${ip(req)}` }),
  signup: rateLimit({ windowMs: 15 * MIN, max: 5, message: 'Too many sign-ups from this network. Try again later.', keyGenerator: (req) => `partner:signup:${ip(req)}` }),
  loginIp: rateLimit({ windowMs: 15 * MIN, max: 30, message: 'Too many sign-in attempts. Try again later.', keyGenerator: (req) => `partner:login:${ip(req)}` }),
  loginEmail: rateLimit({ windowMs: 15 * MIN, max: 10, message: 'Too many sign-in attempts. Try again later.', keyGenerator: (req) => `partner:login:${ip(req)}:${emailOf(req)}` }),
  verify: rateLimit({ windowMs: 15 * MIN, max: 10, message: 'Too many tries. Try again later.', keyGenerator: (req) => `partner:verify:${ip(req)}` }),
  resend: rateLimit({ windowMs: 15 * MIN, max: 5, message: 'Too many code requests. Try again later.', keyGenerator: (req) => `partner:resend:${ip(req)}` }),
  forgot: rateLimit({ windowMs: 15 * MIN, max: 5, message: 'Too many code requests. Try again later.', keyGenerator: (req) => `partner:forgot:${ip(req)}` }),
  reset: rateLimit({ windowMs: 15 * MIN, max: 10, message: 'Too many tries. Try again later.', keyGenerator: (req) => `partner:reset:${ip(req)}` }),
  upload: rateLimit({ windowMs: 15 * MIN, max: 60, message: 'Too many uploads. Try again later.', keyGenerator: (req) => `partner:upload:${ip(req)}` }),
  labels: rateLimit({ windowMs: 15 * MIN, max: 60, message: 'Too many files requested. Try again later.', keyGenerator: (req) => `partner:labels:${ip(req)}` }),
};
router.use(limits.general);

// ── uploads: memory, size-capped, type decided later from the BYTES ──────────
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ATTACHMENT_BYTES, files: MAX_LISTING_IMAGES, fields: 5 } });
const uploadErrors = (err, req, res, next) => {
  if (!(err instanceof multer.MulterError)) return next(err);
  const message = err.code === 'LIMIT_FILE_SIZE' ? `A file is too large (${mb(MAX_ATTACHMENT_BYTES)} maximum).`
    : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `Send up to ${MAX_LISTING_IMAGES} photos, in the "photo" field (documents: one file in "file").`
      : 'Upload error.';
  return res.status(400).json({ success: false, code: 'BAD_FILE', message });
};

const ok = (res, body, status = 200) => res.status(status).json({ success: true, ...body });
const me = protectSupplier;
const approved = requireSupplierStatus(S.APPROVED);
// Suspended suppliers can still SEE their listings; only approved ones change them.
const canRead = requireSupplierStatus(S.APPROVED, S.SUSPENDED);
// Warehouse-partner data (utils/partnerRoles.js): stock, labels, enquiries and
// payments from us. A buyer-only account gets 403 here, whatever its status.
const warehouse = requireSupplierRole('warehouse');
const stockRead = [canRead, warehouse];
const stockWrite = [approved, warehouse];
const sid = (req) => req.supplier._id;
// The full account (godown names) — req.supplier holds only the auth fields.
const profileAccount = async (req) => (await supplierAccounts.findById(sid(req))) || { godowns: [] };

// A browser shows these pages, not the app: an error is a plain sentence, not JSON.
const linkedFile = (load) => asyncHandler(async (req, res) => {
  try {
    const { body, type, name, disposition } = await load(req.query.t);
    res.set({ 'Content-Type': type, 'Content-Disposition': `${disposition}; filename="${name}"`, 'Referrer-Policy': 'no-referrer' });
    return res.send(body);
  } catch (err) {
    if (err instanceof PartnerError) return res.status(err.status).type('text/plain; charset=utf-8').send(err.message);
    throw err;
  }
});

// ── auth ─────────────────────────────────────────────────────────────────────
router.post('/auth/signup', limits.signup, asyncHandler(async (req, res) => ok(res, await auth.signup(req.body || {}), 201)));
router.post('/auth/login', limits.loginIp, limits.loginEmail, asyncHandler(async (req, res) => ok(res, await auth.login(req.body || {}))));
router.post('/auth/forgot', limits.forgot, asyncHandler(async (req, res) => ok(res, await auth.forgot(req.body || {}))));
router.post('/auth/reset', limits.reset, asyncHandler(async (req, res) => ok(res, await auth.reset(req.body || {}))));
router.post('/auth/verify-email', limits.verify, me, asyncHandler(async (req, res) => ok(res, await auth.verifyEmail(sid(req), req.body || {}))));
router.post('/auth/resend-code', limits.resend, me, asyncHandler(async (req, res) => ok(res, await auth.resendCode(sid(req)))));
router.post('/auth/change-password', limits.reset, me, asyncHandler(async (req, res) => ok(res, await auth.changePassword(sid(req), req.body || {}))));
router.post('/auth/logout-all', me, asyncHandler(async (req, res) => ok(res, await auth.logoutAll(sid(req)))));

// ── profile ──────────────────────────────────────────────────────────────────
router.get('/me', me, asyncHandler(async (req, res) => ok(res, { account: await profile.getMe(sid(req)) })));
router.patch('/me', me, asyncHandler(async (req, res) => ok(res, { account: await profile.updateMe(sid(req), req.body || {}) })));
router.post('/me/documents/:kind', limits.upload, me, attachmentSizeGuard, upload.single('file'), uploadErrors,
  asyncHandler(async (req, res) => ok(res, { account: await profile.uploadDocument(sid(req), req.params.kind, req.file) })));
router.post('/me/submit', me, asyncHandler(async (req, res) => ok(res, { account: await profile.submit(sid(req)) })));

// ── listings (approved suppliers; every query filtered by the owner) ─────────
router.get('/listings', me, stockRead, asyncHandler(async (req, res) => ok(res, await listings.list(sid(req), {
  cursor: req.query.cursor, status: req.query.status, limit: req.query.limit, q: req.query.q, stock: req.query.stock,
}))));
// POST /listings/import { csv, apply? }  preview (default) or apply a CSV of products (SKU = identity)
router.post('/listings/import', limits.upload, me, stockWrite,
  asyncHandler(async (req, res) => ok(res, await importCsv(req.supplier, req.body || {}))));
// A scanned code: the products it is on, and the one unit whose serial / unit QR it is.
router.get('/lookup', me, stockRead, asyncHandler(async (req, res) => {
  const [found, acct] = await Promise.all([listings.lookupCode(sid(req), req.query.code), profileAccount(req)]);
  ok(res, { ...found, unit: await serials.unitForCode(sid(req), req.query.code, (g) => godowns.godownName(acct, g)) });
}));
router.get('/listings/:id', me, stockRead, asyncHandler(async (req, res) => ok(res, { listing: await listings.get(sid(req), req.params.id) })));
router.post('/listings', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.create(req.supplier, req.body || {}) }, 201)));
router.patch('/listings/:id', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.update(sid(req), req.params.id, req.body || {}) })));
// Their own stock count (supplier-side only — never changes what the website shows).
router.post('/listings/:id/stock', me, stockWrite, asyncHandler(async (req, res) => ok(res, await stock.move(sid(req), req.params.id, req.body || {}))));
router.get('/listings/:id/stock-moves', me, stockRead, asyncHandler(async (req, res) => ok(res, await stock.moves(sid(req), {
  listingId: req.params.id, cursor: req.query.cursor, limit: req.query.limit,
}))));
// Serial numbers: switch on/off (only with no stock), a product's serials, look one up.
router.post('/listings/:id/serial-tracking', me, stockWrite, asyncHandler(async (req, res) => {
  const [listing] = await listings.viewsOf([await serials.setTracking(sid(req), req.params.id, req.body || {})]);
  ok(res, { listing });
}));
router.get('/listings/:id/serials', me, stockRead, asyncHandler(async (req, res) => {
  const acct = await profileAccount(req);
  ok(res, await serials.forListing(sid(req), req.params.id, { status: req.query.status, cursor: req.query.cursor, limit: req.query.limit }, (g) => godowns.godownName(acct, g)));
}));
router.get('/serials', me, stockRead, asyncHandler(async (req, res) => {
  const acct = await profileAccount(req);
  ok(res, await serials.lookup(sid(req), req.query.q, (g) => godowns.godownName(acct, g)));
}));
// Godowns (stock locations).
router.get('/godowns', me, stockRead, asyncHandler(async (req, res) => ok(res, await godowns.list(sid(req)))));
router.post('/godowns', me, stockWrite, asyncHandler(async (req, res) => ok(res, await godowns.add(sid(req), req.body || {}), 201)));
router.patch('/godowns/:id', me, stockWrite, asyncHandler(async (req, res) => ok(res, await godowns.update(sid(req), req.params.id, req.body || {}))));
router.get('/stock-moves', me, stockRead, asyncHandler(async (req, res) => ok(res, await stock.moves(sid(req), { cursor: req.query.cursor, limit: req.query.limit }))));
router.patch('/listings/:id/availability', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.setAvailability(sid(req), req.params.id, req.body || {}) })));
router.post('/listings/:id/submit', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.submit(sid(req), req.params.id) })));
router.post('/listings/:id/withdraw', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.withdraw(sid(req), req.params.id) })));
router.post('/listings/:id/photos', limits.upload, me, stockWrite, attachmentSizeGuard, upload.array('photo', MAX_LISTING_IMAGES), uploadErrors,
  asyncHandler(async (req, res) => ok(res, { listing: await listings.addPhotos(sid(req), req.params.id, req.files) })));
router.delete('/listings/:id/photos/:photoId', me, stockWrite, asyncHandler(async (req, res) => ok(res, { listing: await listings.removePhoto(sid(req), req.params.id, req.params.photoId) })));

// ── enquiries procurement sent this supplier (linked Supplier record only) ──
router.get('/enquiries', me, stockRead, asyncHandler(async (req, res) => ok(res, await enquiries.list(req.supplier, {
  cursor: req.query.cursor, filter: req.query.filter, limit: req.query.limit,
}))));
router.get('/enquiries/:id', me, stockRead, asyncHandler(async (req, res) => ok(res, { enquiry: await enquiries.get(req.supplier, req.params.id) })));
// Replying is a supplier action: approved only (a suspended supplier can still read).
router.put('/enquiries/:id/reply', me, stockWrite, asyncHandler(async (req, res) => ok(res, { enquiry: await enquiries.reply(req.supplier, req.params.id, req.body || {}) })));

// ── payments: READ ONLY (no write route exists), linked Supplier record only ──
router.get('/payments/summary', me, stockRead, asyncHandler(async (req, res) => ok(res, await payments.summary(req.supplier))));
router.get('/payments', me, stockRead, asyncHandler(async (req, res) => ok(res, await payments.list(req.supplier, {
  cursor: req.query.cursor, limit: req.query.limit,
}))));

// The monthly statement, on screen or as a 10-minute PDF / CSV link (signed, like labels).
router.get('/payments/statement', me, stockRead, asyncHandler(async (req, res) => ok(res, await statements.statement(req.supplier, { month: req.query.month }))));
router.post('/payments/statement/link', limits.labels, me, stockRead, asyncHandler(async (req, res) => ok(res, await statements.link(req.supplier, req.body || {}))));
router.get('/payments/statement/file', limits.labels, linkedFile(statements.file));

// ── Updates feed (derived from the records themselves; read marker only) ────
// The supplier's PRIVATE expenses ledger (no staff route reads it).
router.get('/expenses', me, canRead, asyncHandler(async (req, res) => ok(res, await expenses.list(sid(req), {
  month: req.query.month, category: req.query.category, cursor: req.query.cursor, limit: req.query.limit,
}))));
router.get('/expenses/report', me, canRead, asyncHandler(async (req, res) => ok(res, await expenses.report(sid(req), { to: req.query.to, months: req.query.months }))));
router.post('/expenses', me, approved, asyncHandler(async (req, res) => {
  const out = await expenses.create(sid(req), req.body || {});
  ok(res, out, out.replayed ? 200 : 201);
}));
router.patch('/expenses/:id', me, approved, asyncHandler(async (req, res) => ok(res, await expenses.update(sid(req), req.params.id, req.body || {}))));
router.delete('/expenses/:id', me, approved, asyncHandler(async (req, res) => ok(res, await expenses.remove(sid(req), req.params.id))));

// The supplier's own stock report (read-only, their rows only).
router.get('/reports/stock', me, stockRead, asyncHandler(async (req, res) => ok(res, await reports.stock(sid(req), { from: req.query.from, to: req.query.to }))));
// What sells and what sits, from the supplier's own recorded sales.
router.get('/reports/sales', me, stockRead, asyncHandler(async (req, res) => ok(res, await salesInsights(sid(req), { days: req.query.days, listingId: req.query.listingId }))));
// Stock takes: count a godown over time, then see what was short (counts go through /listings/:id/stock).
router.get('/stock-takes', me, stockRead, asyncHandler(async (req, res) => ok(res, await stockTakes.list(sid(req), { cursor: req.query.cursor, limit: req.query.limit }))));
router.post('/stock-takes', me, stockWrite, asyncHandler(async (req, res) => {
  const out = await stockTakes.start(sid(req), req.body || {});
  ok(res, out, out.created ? 201 : 200);
}));
router.get('/stock-takes/:id', me, stockRead, asyncHandler(async (req, res) => ok(res, await stockTakes.report(sid(req), req.params.id))));
router.post('/stock-takes/:id/finish', me, stockWrite, asyncHandler(async (req, res) => ok(res, await stockTakes.finish(sid(req), req.params.id))));
// Printed barcode labels: a 10-minute link the app opens in the phone's browser.
// The file route has no Bearer (a browser opens it); its signed token is the key.
router.post('/labels', limits.labels, me, stockRead, asyncHandler(async (req, res) => ok(res, await labels.link(req.supplier, req.body || {}))));
router.get('/labels/file', limits.labels, linkedFile(async (t) => {
  const { pdf, name } = await labels.file(t);
  return { body: pdf, type: 'application/pdf', name, disposition: 'inline' };
}));
router.get('/dashboard', me, canRead, asyncHandler(async (req, res) => ok(res, await dashboard.get(req.supplier))));
router.get('/notifications', me, canRead, asyncHandler(async (req, res) => ok(res, await notifications.feed(req.supplier))));
router.post('/notifications/seen', me, canRead, asyncHandler(async (req, res) => ok(res, await notifications.markSeen(req.supplier))));
// This phone's Expo push token. Any signed-in status: a supplier waiting for review
// is told on the phone when procurement approves or asks for a fix.
router.put('/me/push-token', me, asyncHandler(async (req, res) => ok(res, await push.registerDevice(req.supplier, req.body || {}))));
router.delete('/me/push-token', me, asyncHandler(async (req, res) => ok(res, await push.unregisterDevice(req.supplier, req.body || {}))));

// Carkart (our wholesale shop): bulk buyers only.
router.use('/shop', partnerShop);

// Unknown partner path → JSON 404 (not the site's HTML/notFound handler).
router.use((req, res) => res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Not found.' }));

// Our own errors → their status + code. Everything else → the global handler.
 
router.use((err, req, res, next) => {
  if (err instanceof PartnerError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...err.extra });
  }
  return next(err);
});

export default router;
