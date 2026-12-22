import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, adminOrMarketing, adminOrTeams } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import { campaignSummary, createCampaign, listCampaigns, listRegistrations, updateCampaign } from '../services/qrCouponService.js';

/*
  QR coupon campaigns for staff. Marketing + admin run them; Sales (GTM) also sees the
  results and every registration (owner, 2026-12-22: visible to both teams).
*/
const router = express.Router();
router.use(authenticatedUserRateLimit, protect);
const canView = adminOrTeams('marketing', 'sales');
const str = (v) => (typeof v === 'string' ? v : '');

router.get('/', canView, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listCampaigns()) });
}));
router.post('/', adminOrMarketing, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, campaign: await createCampaign(req.user, req.body, req) });
}));
router.patch('/:id', adminOrMarketing, asyncHandler(async (req, res) => {
  res.json({ success: true, campaign: await updateCampaign(req.user, req.params.id, req.body, req) });
}));
router.get('/:id/summary', canView, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await campaignSummary(req.params.id)) });
}));
router.get('/:id/registrations', canView, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listRegistrations(req.params.id, { cursor: str(req.query.cursor), search: str(req.query.search) })) });
}));

export default router;
