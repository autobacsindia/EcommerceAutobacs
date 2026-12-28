/**
 * COPY of RV web's Front-end/web/src/lib/sales/panelRules.ts: the panel's own limits,
 * as the Sales playbook quotes them. The server owns the real values (named beside
 * each one). Change the server first, then the web file, then this one;
 * tests/webParity1209.test.ts fails when this copy and the web file differ.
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
