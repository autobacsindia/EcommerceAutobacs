/**
 * Installer Finder — /api/v1/installers
 *
 *   GET    /                 public list (active, A→Z, keyset cursor, ≤500 a page)
 *                            ?state=&city=&pincode=&q=&cursor=&limit=
 *   GET    /sitemap          slug + updatedAt for sitemap.xml
 *   GET    /:slug            one active installer (404 otherwise)
 *   GET    /admin            staff list (all, incl. inactive)   admin + marketing
 *   GET    /admin/:id        one, for the editor                admin + marketing
 *   POST   /admin            create                             admin + marketing
 *   PUT    /admin/:id        update                             admin + marketing
 *   DELETE /admin/:id        delete                             admin only
 *
 * Mounted under publicBrowsingRateLimit (cf-connecting-ip keyed). Admin routes are
 * declared first so "admin" / "sitemap" are never read as a slug.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, admin, adminOrTeams } from '../middleware/authMiddleware.js';

// The Operations team adds and edits installers (owner, 2026-12-14); admins too. Delete stays admin-only.
const installerStaff = adminOrTeams('operations');
import { httpCache } from '../middleware/httpCache.js';
import { plainQuery } from '../utils/listQuery.js';
import {
  listPublic,
  getPublicBySlug,
  sitemapEntries,
  adminList,
  adminGet,
  createInstaller,
  updateInstaller,
  removeInstaller,
  InstallerInputError,
} from '../services/installerService.js';

const router = express.Router();

/** A 400 with the per-field messages the staff editor shows beside each input. */
const sendInputError = (res, err) => res.status(400).json({ success: false, message: err.message, errors: err.errors });

const withInputErrors = (fn) => asyncHandler(async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err instanceof InstallerInputError) return sendInputError(res, err);
    throw err;
  }
});

// ── Staff panel ─────────────────────────────────────────────────────────────
router.get('/admin', protect, installerStaff, asyncHandler(async (req, res) => {
  const { q, status, cursor, limit } = plainQuery(req.query);
  const page = await adminList({ q, status, cursor, limit });
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...page });
}));

router.get('/admin/:id', protect, installerStaff, asyncHandler(async (req, res) => {
  const installer = await adminGet(req.params.id);
  if (!installer) return res.status(404).json({ success: false, message: 'Installer not found' });
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, installer });
}));

router.post('/admin', protect, installerStaff, withInputErrors(async (req, res) => {
  const installer = await createInstaller(req.body || {});
  res.status(201).json({ success: true, installer });
}));

router.put('/admin/:id', protect, installerStaff, withInputErrors(async (req, res) => {
  const installer = await updateInstaller(req.params.id, req.body || {});
  if (!installer) return res.status(404).json({ success: false, message: 'Installer not found' });
  res.json({ success: true, installer });
}));

router.delete('/admin/:id', protect, admin, asyncHandler(async (req, res) => {
  const removed = await removeInstaller(req.params.id);
  if (!removed) return res.status(404).json({ success: false, message: 'Installer not found' });
  res.json({ success: true });
}));

// ── Public ──────────────────────────────────────────────────────────────────
router.get('/sitemap', asyncHandler(async (_req, res) => {
  const installers = await sitemapEntries();
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ installers });
}));

router.get('/', httpCache('INSTALLER_LIST'), asyncHandler(async (req, res) => {
  const { state, city, pincode, q, cursor, limit } = plainQuery(req.query);
  const page = await listPublic({ state, city, pincode, q, cursor, limit });
  res.json({ success: true, ...page });
}));

router.get('/:slug', httpCache('INSTALLER_ITEM'), asyncHandler(async (req, res) => {
  const installer = await getPublicBySlug(req.params.slug);
  if (!installer) return res.status(404).json({ success: false, message: 'Installer not found' });
  res.json({ success: true, installer });
}));

export default router;
