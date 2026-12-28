/**
 * The panel's own limits, as the Sales playbook quotes them to the GTM team.
 *
 * The real values live in Back-end/server (named beside each one); the web app
 * cannot import them. Two tests compare the two sides and fail on a drift:
 * panelRules.test.ts here and tests/unit/config/salesPlaybookRules.test.js there.
 * Change a rule on the server first, then here. Roav Points values and the daily
 * targets are NOT here: the admin edits those, so the page reads them live.
 */
export const PANEL_RULES = {
  leadTouchMinutes: 15, // config/leadConstants.js LEAD_AUTO_ASSIGN.touchMin
  leadOvernightTouchMinutes: 60, // config/leadConstants.js LEAD_AUTO_ASSIGN.overnightTouchMin
  overdueHeadHours: 2, // config/leadConstants.js META_LEAD_ESCALATE_HEAD_MIN
  overdueAdminHours: 24, // config/leadConstants.js META_LEAD_ESCALATE_MANAGERS_MIN
  approvalAbovePercent: 10, // utils/discountApproval.js APPROVAL_THRESHOLD_PERCENT
  quotationValidDays: 7, // config/quotation.js QUOTATION_VALID_DAYS
  quoteChaseDays: 2, // services/salesQuotationService.js CHASE_AFTER_DAYS
  paymentLinkHours: 48, // services/offlineOrderService.js PAYMENT_LINK_TTL_MS
  rescueGapDays: 3, // services/checkoutRescueService.js RESCUE_GAP_DAYS
  whatsappFreeReplyHours: 24, // services/rexa/chatPanelService.js WINDOW_MS (Instagram uses the same)
  noSaleDays: 3, // services/gtmSales/progress.js NO_SALE_DAYS
  monthEndDays: 10, // services/gtmSales/calendar.js COUNTDOWN_DAYS
} as const;
