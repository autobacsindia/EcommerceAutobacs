/**
 * Feature switches.
 *
 *   GET   /features/manage                 Developer head, or admin (view only): every app + switch
 *   PATCH /features/manage/:app/:key       Developer head only: { enabled, confirm? }
 *   GET   /features/:app                   an app reads its own switches
 *                                            public apps: anyone; staff apps: signed-in staff/admin
 *
 * `/manage` is declared before `/:app` so it can never be read as an app name.
 * Not signed in → 401 (protect); signed in but not allowed → 403. Never 200.
 *
 * The read answer is `no-store`: Redis holds it server-side and is purged on every
 * change, so there is no edge or browser copy that could serve a stale switch.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin, developerHeadOnly, developerHeadOrAdmin } from '../middleware/authMiddleware.js';
import { publicBrowsingRateLimit } from '../middleware/rate-limit/ecommerceLimiters.js';
import { FEATURE_APPS, isFeatureApp } from '../config/featureFlags.js';
import { getAppFlags, listAllFlags, setFlag, FeatureFlagError } from '../services/featureFlagService.js';

const router = express.Router();

const noStore = (res) => res.set('Cache-Control', 'no-store');

router.get('/manage', protect, developerHeadOrAdmin, asyncHandler(async (req, res) => {
  noStore(res);
  res.json({ success: true, apps: await listAllFlags() });
}));

router.patch('/manage/:app/:key', protect, developerHeadOnly, asyncHandler(async (req, res) => {
  try {
    const result = await setFlag({
      app: req.params.app,
      key: req.params.key,
      enabled: req.body?.enabled,
      confirm: req.body?.confirm,
      req,
    });
    noStore(res);
    res.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof FeatureFlagError) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    throw err;
  }
}));

/** Staff apps' switches need a staff session; public apps' do not. */
const readGate = (req, res, next) => {
  const { app } = req.params;
  if (!isFeatureApp(app)) return res.status(404).json({ success: false, message: 'Unknown app' });
  if (FEATURE_APPS[app].audience === 'public') return next();
  return protect(req, res, (err) => (err ? next(err) : staffOrAdmin(req, res, next)));
};

router.get('/:app', publicBrowsingRateLimit, readGate, asyncHandler(async (req, res) => {
  noStore(res);
  res.json({ success: true, ...(await getAppFlags(req.params.app)) });
}));

export default router;
