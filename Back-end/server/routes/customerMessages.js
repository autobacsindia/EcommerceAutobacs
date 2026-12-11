/**
 * "Messages sent to customers" (/api/v1/customer-messages) — read only.
 *
 *   GET /customer-messages               the history, newest first, cursor-paginated
 *   GET /customer-messages/email-status  is email sending blocked (ZeptoMail out of credit)?
 *
 * Admins and the marketing team only (adminOrMarketing); every other role and team
 * gets 403. Nothing here sends, re-sends or changes a message.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, adminOrMarketing } from '../middleware/authMiddleware.js';
import { adminRouteRateLimit } from '../middleware/rateLimitMiddleware.js';
import { listCustomerMessages } from '../services/customerMessageService.js';
import { getEmailCreditStatus } from '../services/email/creditAlert.js';

const router = express.Router();
router.use(protect, adminRouteRateLimit, adminOrMarketing);

router.get('/', asyncHandler(async (req, res) => {
  const page = await listCustomerMessages(req.query);
  // Names, emails and phone numbers: never cached anywhere shared.
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...page });
}));

// Drives the "Emails are not sending" banner in the staff panel. No customer data.
router.get('/email-status', asyncHandler(async (req, res) => {
  const status = await getEmailCreditStatus();
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...status });
}));

export default router;
