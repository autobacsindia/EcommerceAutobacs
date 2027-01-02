import * as extraCharges from '../services/orderExtraChargeService.js';
import * as extraReceived from '../services/extraReceivedService.js';
import * as payLater from '../services/payLaterService.js';
import * as salesType from '../services/salesTypeService.js';
import * as supplierParts from '../services/supplierPartsService.js';
import { confirmShipsFrom } from '../services/shipsFromService.js';
import express from 'express';
import { officeHoursLines } from '../config/officeHours.js';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import * as productChanges from '../services/productChangeService.js';
import priceCorrections from '../services/priceCorrectionService.js';
import { validateRequest } from '../middleware/validateRequest.js';
import * as orderExport from '../services/orderExportService.js';
import auditLogger from '../services/auditLogger.js';
import {
  authenticatedUserRateLimit,
  orderExportRateLimit,
  resetPasswordRateLimit,
  verifyEmailRateLimit,
} from '../middleware/rateLimitMiddleware.js';
import {
  validateTeamQuery,
  validateStaffInvite,
  validateInviteIdParam,
  validateMemberIdParam,
  validateMemberUpdate,
  validateInviteToken,
  validateAcceptInvite,
  validateCompanyAccount,
  validatePasswordReset,
  validateLoginList,
  validateLoginAction,
  validateLoginPlace,
  validateOwnPasswordChange,
  validateSalesProductSearch,
  validatePaidOrdersQuery, validateOrderExport,
  validateAttributionList,
  validateBankTransferList,
  validateBankTransferId,
  validateBankTransferFile,
  validateBankTransferReject,
  validateExtraChargeId,
  validatePriceCorrectionId,
  validatePriceCorrectionRaise,
  validatePriceCorrectionPay, validateProductChangeFile, validateProductChangeId, validateProductChangeLine,
  validatePriceCorrectionQueue,
  validateExtraChargeList,
  validateExtraChargeFile,
  validateExtraReceivedList,
  validatePayLaterList,
  validatePayLaterApprove,
  validateSalesTypeList,
  validateSalesTypeApprove,
  validateSalesTypeChange,
  validateSetSeller, validateCreditProofFile,
  validateOrderIdParam,
  validateSalesOrder,
  validateQuotationIdParam,
  validateQuotationEdit,
  validateApprovalRequest,
  validateApprovalDecision,
  validateQuotationHold,
  validateOrderHold,
  validateSalesOrderList,
  validateQuotationList,
  validateQuotationChase,
  validatePaymentParts,
  validatePaymentPartParam,
  validateWorkQueue,
  validateWorkOrder,
  validateWorkParcel, validateWorkParcelPhoto,
  validateStockUpdate,
  validatePaymentInitiated,
  validateShipWithProof,
  validateDispatchOwnStock,
  validateWorkLineOnly,
  validateAddSupplierPart,
  validateEditSupplierPart,
  validateChangeSupplier, validateReviewSupplierChange, validateShipsFrom,
  validateRemoveSupplierPart,
  validateEditParcel,
  validateParcelStep,
  validateParcelEta,
  validateOverdueReason,
  validateOverdueReasonFile,
  validateCustomerDecision,
  validateRefundReview,
  validateRefundRetry,
  validateRefundMarkPaid,
  validateRefundMarkUnpaid,
  validateCustomerBankRead,
  validateCustomerBankSave,
  validateCustomerBankRemove,
  validateMarkDelivered,
  validateUndoDelivered,
} from '../validators/staff.validator.js';
import { markRefunded, markNotRefunded } from '../services/teamRefundStatusService.js';
import staffTaskRoutes from './staffTasks.js';
import staffLessonRoutes from './staffLessons.js';
import staffProblemRoutes from './staffProblems.js';
import staffTrainingRoutes from './staffTraining.js';
import staffDepartureRoutes from './staffDepartures.js';
import staffPastMemberRoutes from './staffPastMembers.js';
import pastSaleRoutes from './pastSales.js';
import staffReturnRoutes from './staffReturns.js';
import staffPreOrderRoutes from './staffPreOrders.js';
import staffLeadRoutes from './staffLeads.js';
import staffCheckoutRescueRoutes from './staffCheckoutRescue.js';
import staffOrderInstallerRoutes from './staffOrderInstallers.js';
import staffLifeCycleRoutes from './staffLifeCycle.js';
import staffGtmMetricsRoutes from './staffGtmMetrics.js';
import staffScorecardRoutes from './staffScorecard.js';
import staffSalesActivityRoutes from './staffSalesActivity.js';
import staffCalendarRoutes from './staffCalendar.js';
import staffCompanyCalendarRoutes from './staffCompanyCalendar.js';
import staffMetaLeadRoutes from './staffMetaLeads.js';
import staffSalesInboxRoutes from './staffSalesInbox.js';
import staffWorkspaceRoutes from './staffWorkspace.js';
import {
  uploadProofPhotos, uploadOverdueReasonFile, handleAttachmentError, attachmentSizeGuard, concurrentUploadGuard, uploadPaymentProof, uploadPayDetailsQr, uploadCreditProof,
} from '../middleware/uploadMiddleware.js';
import {
  listQueue,
  getOrder as getWorkOrder,
  getProofPhoto,
  setStock,
  setPaymentInitiated,
  undoStock,
  undoDecision,
  editShipment,
  shipWithProof,
  dispatchOwnStock,
  recordDecision,
  reviewRefund,
  retryRefund,
  markDelivered,
  addParcelStep,
  setParcelEta,
  setParcelOverdueReason,
  getOverdueReasonFile,
  undoDelivered,
} from '../services/teamWorkflowService.js';
import {
  describeStaff,
  listTeam,
  inviteMember,
  revokeInvite,
  deactivateMember,
  updateMember,
  verifyInvite,
  acceptInvite,
  createCompanyAccount,
  resetCompanyPassword,
  changeOwnPassword,
  listPanelPhotos,
} from '../services/staffService.js';
import * as loginAdmin from '../services/staffLoginAdmin.js';
import {
  generateTokenPair as generateSessionTokenPair,
  storeRefreshToken,
  setAccessTokenCookie,
  setRefreshTokenCookie,
} from '../utils/sessionManager.js';
import {
  searchSalesProducts,
  listSalesOrders,
  salesListFilterOptions,
  holdSalesOrder,
  resumeSalesOrder,
  listPaidSalesOrders,
  reissuePaymentLink,
  cancelUnpaidSalesOrder,
  editSalesOrderDelivery,
  getSalesOrder,
} from '../services/salesOrderService.js';
import { getQuotationPdf } from '../services/quotationService.js';
import { quotePrefill, quotesForLead } from '../services/leadQuoteService.js';
import { validateQuoteLead, validateLeadQuoteParams } from '../validators/staff.validator.js';
import { staffOrderSummary } from '../services/staffOrderSummary.js';
import deliveryFeeService from '../services/deliveryFeeService.js';
import { getBankAccount, saveBankAccount, removeBankAccount } from '../services/customerBankService.js';
import {
  createQuotation, updateQuotation, cancelQuotation, acceptQuotation, holdQuotation, resumeQuotation,
  getQuotation, listQuotations, getQuotationDocument, listQuotesToChase,
} from '../services/salesQuotationService.js';
import { sendOnOrder } from '../services/onOrderService.js';
import { requestApproval, decideApproval, canDecide } from '../services/quotationApprovalService.js';
import { loadReadable, mayRead as mayReadQuotation } from '../services/salesQuotationService.js';
import { claimQuotation, shareQuotation } from '../services/partnerQuotationService.js';
import { requestPayment, cancelPart, getPaymentRequestPdf } from '../services/salesPaymentService.js';
import { setPayDetails, readPayDetailsQr } from '../services/salesPayDetailsService.js';
import { canSell, STAFF_TEAMS } from '../config/staff.js';
import { listSellers, listWebsiteOrders, getWebsiteOrder, setSeller, getProofFile } from '../services/orderAttributionService.js';
import { listPins, pinOrder, unpinOrder } from '../services/orderPinService.js';
import * as customerType from '../services/customerTypeService.js';
import {
  recordBankTransfer, recordExtraChargeTransfer, confirmBankTransfer, rejectBankTransfer, listBankTransfers, transferFilterOptions, getBankTransfer, getBankTransferDetails,
  editBankTransfer, withdrawBankTransfer, getTransferFile,
} from '../services/bankTransferService.js';

/**
 * Staff panel API (/api/v1/staff). Two halves:
 *   - public invite redemption (the invitee has no account yet)
 *   - the signed-in panel (active staff or admin; scope enforced in staffService)
 */
const router = express.Router();

// ── Public: invite redemption ────────────────────────────────────────────────

// @route  GET /staff/invites/verify?token=
router.get('/invites/verify', verifyEmailRateLimit, validateInviteToken, validateRequest,
  asyncHandler(async (req, res) => {
    const invite = await verifyInvite(req.query.token);
    res.json({ success: true, invite });
  }));

// @route  POST /staff/invites/accept  { token, password }
router.post('/invites/accept', resetPasswordRateLimit, validateAcceptInvite, validateRequest,
  asyncHandler(async (req, res) => {
    const result = await acceptInvite(req.body.token, req.body.password, req);
    res.json({ success: true, message: 'Your access is active. Sign in to continue.', ...result });
  }));

// ── Signed-in panel ──────────────────────────────────────────────────────────

router.use(authenticatedUserRateLimit, protect, staffOrAdmin);

// Tasks given to people in the panel (routes/staffTasks.js) — behind the gate above.
router.use('/tasks', staffTaskRoutes);

// RV Workspace app: phone tokens, notification centre, mute settings (routes/staffWorkspace.js).
router.use('/workspace', staffWorkspaceRoutes);

// The Lesson Library: training that heads and admins post.
router.use('/lessons', staffLessonRoutes);

// Problems staff ran into, what they tried and how they solved them (shared know-how).
router.use('/problems', staffProblemRoutes);

// Training paths, the module test and the head's sign-off.
router.use('/training', staffTrainingRoutes);

// Resignations and handovers.
router.use('/departures', staffDepartureRoutes);

// People who left a team, and their work history.
router.use('/past-members', staffPastMemberRoutes);

// Past (offline) sales (routes/pastSales.js) — GTM sellers, accounts, admin.
router.use('/past-sales', pastSaleRoutes);

// Pre-order bookings (routes/staffPreOrders.js) — ready to dispatch, balance, decisions.
router.use('/pre-orders', staffPreOrderRoutes);
// Returns (routes/staffReturns.js) — raise, review, pickup, inspect, refund, supplier claims.
router.use('/returns', staffReturnRoutes);

// The GTM leads sheet (routes/staffLeads.js) — see, follow up, release, reassign.
router.use('/leads', staffLeadRoutes);
// Checkout rescue (routes/staffCheckoutRescue.js): unpaid website checkouts → a fresh link on WhatsApp.
router.use('/checkout-rescue', staffCheckoutRescueRoutes);
// "Customer needs an installer" on an order (services/orderInstallerService.js decides who may do what).
router.use('/order-installers', staffOrderInstallerRoutes);
// The order life cycle: the customer call and handover date (services/lifeCycle/).
router.use('/life-cycle', staffLifeCycleRoutes);
// GTM reply time and closing rate: admin + GTM head (routes/staffGtmMetrics.js).
router.use('/gtm-metrics', staffGtmMetricsRoutes);
// Weekly role scorecard: own card, a head's team, the admin's every team (routes/staffScorecard.js).
router.use('/scorecard', staffScorecardRoutes);
// Daily follow-up target, my day, everyone's numbers (routes/staffSalesActivity.js).
router.use('/sales-activity', staffSalesActivityRoutes);
// One WhatsApp-style list of every lead source (routes/staffSalesInbox.js).
router.use('/sales-inbox', staffSalesInboxRoutes);
// The Meta leads tab: rows from the sales lead sheet (routes/staffMetaLeads.js).
router.use('/meta-leads', staffMetaLeadRoutes);
// The sales calendar (routes/staffCalendar.js).
router.use('/calendar', staffCalendarRoutes);
// The company calendar for every team (routes/staffCompanyCalendar.js).
router.use('/company-calendar', staffCompanyCalendarRoutes);

// @route  GET /staff/me — the caller's team profile (null for an admin)
router.get('/me', (req, res) => {
  res.json({ success: true, staff: describeStaff(req.user), isAdmin: req.user.role === 'admin' });
});

// @route  GET /staff/office-hours — every dated line of the company's hours, oldest first,
// so a screen can show the hours of any day without a copy of its own.
router.get('/office-hours', (req, res) => {
  res.json({ success: true, officeHours: officeHoursLines() });
});

// @route  GET /staff/photos — { userId: photoUrl } for everyone in the panels who has one.
router.get('/photos', asyncHandler(async (_req, res) => {
  res.json({ success: true, photos: await listPanelPhotos() });
}));

// @route  POST /staff/password { currentPassword, newPassword } — change my own password.
// Email (invite) staff only; a company account's password is the admin's to change.
// Every other session ends; this device gets fresh cookies so the person stays signed in.
router.post('/password', resetPasswordRateLimit, validateOwnPasswordChange, validateRequest, asyncHandler(async (req, res) => {
  const user = await changeOwnPassword(req.user, req.body, req);
  const ip = req.headers['cf-connecting-ip'] || req.ip;
  const ua = req.headers['user-agent'];
  const tokens = generateSessionTokenPair(user, ip, ua);
  await storeRefreshToken(user, tokens.refreshToken, tokens.refreshTokenExpiry, ip, ua);
  setAccessTokenCookie(res, tokens.accessToken, tokens.accessTokenExpiry);
  setRefreshTokenCookie(res, tokens.refreshToken, tokens.refreshTokenExpiry);
  res.json({ success: true, message: 'Password changed.' });
}));

// @route  POST /staff/accounts { name, username, phone, password, team?, isHead? }
// A company-owned login (config/staff.js). Admin: any team; head: members of their own.
router.post('/accounts', validateCompanyAccount, validateRequest, asyncHandler(async (req, res) => {
  const member = await createCompanyAccount(req.user, req.body, req);
  res.status(201).json({ success: true, member });
}));

// @route  POST /staff/members/:id/password { password } — reset a company account's password
router.post('/members/:id/password', validatePasswordReset, validateRequest, asyncHandler(async (req, res) => {
  const member = await resetCompanyPassword(req.user, req.params.id, req.body.password, req);
  res.json({ success: true, member });
}));

// @route  GET /staff/members/:id/password — RETIRED 2027-01-02: readable passwords are no longer
// kept. Answers "not saved, set a new one", which screens and apps already out there can show.
router.get('/members/:id/password', validateMemberIdParam, validateRequest, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, password: null, reason: 'not_saved' });
});

// ── Logins across the company: HR and admins (services/staffLoginAdmin.js) ──

// @route  GET /staff/logins?state=current|removed
router.get('/logins', validateLoginList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, logins: await loginAdmin.listLogins(req.user, { state: req.query.state }) });
}));

// @route  POST /staff/members/:id/{pause|resume|sign-out|make-admin} { reason? }
// @route  POST /staff/members/:id/{restore|remove-admin} { team, isHead?, subRole?, password?, reason? }
for (const [path, validate, act] of [
  ['pause', validateLoginAction, loginAdmin.pauseLogin],
  ['resume', validateLoginAction, loginAdmin.resumeLogin],
  ['sign-out', validateLoginAction, loginAdmin.signOutEverywhere],
  ['make-admin', validateLoginAction, loginAdmin.makeAdmin],
  ['restore', validateLoginPlace, loginAdmin.restoreLogin],
  ['remove-admin', validateLoginPlace, loginAdmin.removeAdmin],
]) {
  router.post(`/members/:id/${path}`, validate, validateRequest, asyncHandler(async (req, res) => {
    res.json({ success: true, login: await act(req.user, req.params.id, req.body, req) });
  }));
}

// @route  GET /staff/team?team= — members + open invites
router.get('/team', validateTeamQuery, validateRequest, asyncHandler(async (req, res) => {
  const data = await listTeam(req.user, req.query.team);
  res.json({ success: true, ...data });
}));

// @route  POST /staff/invites  { name, email, phone, team?, isHead? }
router.post('/invites', validateStaffInvite, validateRequest, asyncHandler(async (req, res) => {
  const result = await inviteMember(req.user, req.body, req);
  res.status(201).json({ success: true, ...result });
}));

// @route  DELETE /staff/invites/:id — withdraw an open invite
router.delete('/invites/:id', validateInviteIdParam, validateRequest, asyncHandler(async (req, res) => {
  const invite = await revokeInvite(req.user, req.params.id, req);
  res.json({ success: true, invite });
}));

// @route  PUT /staff/members/:id — HR or an admin edits name, mobile, username, team, head, GTM role
router.put('/members/:id', validateMemberUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, member: await updateMember(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/members/:id/deactivate { reason? } — remove someone's staff access
router.post('/members/:id/deactivate', validateLoginAction, validateRequest, asyncHandler(async (req, res) => {
  const member = await deactivateMember(req.user, req.params.id, req, { reason: req.body?.reason });
  res.json({ success: true, member });
}));

// ── Sales panel (team scope enforced in salesOrderService) ──────────────────

// @route  GET /staff/sales/products?q= — product picker with current prices
router.get('/sales/products', validateSalesProductSearch, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, products: await searchSalesProducts(req.user, req.query.q) });
}));

// @route  POST /staff/sales/orders — RETIRED: GTM sells quotation-first now.
// A quotation is created and shared, accepted, and payment is requested on the
// resulting order (routes below). Non-sellers still get 403, as before.
router.post('/sales/orders', (req, res) => {
  if (!canSell(req.user)) return res.status(403).json({ success: false, message: 'Not authorized.' });
  return res.status(410).json({ success: false, message: 'Create a quotation first, then accept it and request payment.' });
});

// ── Quotations (salesQuotationService) ──────────────────────────────────────

const sendPdf = (res, { buffer, filename }) => {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${filename}"`,
    // Customer names, phone and prices: never cached by a browser or a proxy.
    'Cache-Control': 'private, no-store',
    'Content-Length': buffer.length,
  });
  res.send(buffer);
};

// @route  POST /staff/sales/quotations — new quotation (same body as a sales order)
router.post('/sales/quotations', validateSalesOrder, validateQuoteLead, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, quotation: await createQuotation(req.user, req.body, req) });
}));

// @route  GET /staff/sales/filter-options — the sales lists' "Salesman" choices (head / admin; none for a seller)
router.get('/sales/filter-options', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await salesListFilterOptions(req.user)) });
}));

// @route  GET /staff/sales/leads/:kind(lead|meta)/:id/quote-prefill — "Make a quote" on a lead:
// the form's customer, city and a note from the lead. Never a price. The seller following
// up on the lead, or the GTM head (leadQuoteService.assertMayQuoteLead).
router.get('/sales/leads/:kind/:id/quote-prefill', validateLeadQuoteParams, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await quotePrefill(req.user, req.params.kind, req.params.id)) });
}));

// @route  GET /staff/sales/leads/:kind(lead|meta)/:id/quotations — the lead's quotations the viewer may open
router.get('/sales/leads/:kind/:id/quotations', validateLeadQuoteParams, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await quotesForLead(req.user, req.params.kind, req.params.id, { mayRead: mayReadQuotation })) });
}));

// @route  GET /staff/sales/quotations?status=&q=&seller=&from=&to=&sort=&cursor= — own (lead) / all (head)
router.get('/sales/quotations', validateQuotationList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listQuotations(req.user, req.query)) });
}));

// @route  GET /staff/sales/quotations-to-chase?seller=&cursor= — open quotes untouched for days; own (seller) / team (head)
router.get('/sales/quotations-to-chase', validateQuotationChase, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listQuotesToChase(req.user, req.query)) });
}));

router.get('/sales/quotations/:id', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  const quotation = await getQuotation(req.user, req.params.id);
  // Whether this viewer may approve / reject the waiting discount request.
  if (quotation.approval?.state === 'pending') {
    quotation.approval.canDecide = await canDecide(req.user, await loadReadable(req.user, req.params.id));
  }
  res.json({ success: true, quotation });
}));

// @route  PUT /staff/sales/quotations/:id — edit a quotation (new version); an accepted, unpaid one re-opens
// { ...quotation body, discount?: { percent, reason }, confirmNotPaid? }
router.put('/sales/quotations/:id', validateQuotationIdParam, validateQuotationEdit, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await updateQuotation(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/sales/quotations/:id/claim — take a Carkart request nobody has taken
router.post('/sales/quotations/:id/claim', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await claimQuotation(req.user, req.params.id, req) });
}));

// @route  POST /staff/sales/quotations/:id/share — show this version to the Carkart buyer in their app
router.post('/sales/quotations/:id/share', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await shareQuotation(req.user, req.params.id, req) });
}));

router.post('/sales/quotations/:id/cancel', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await cancelQuotation(req.user, req.params.id, req) });
}));

// @route  POST /staff/sales/quotations/:id/on-order { expectedBy: YYYY-MM-DD, note? } — send for Procurement's and Accounts' approval
router.post('/sales/quotations/:id/on-order', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await sendOnOrder(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/sales/quotations/:id/hold { until?, note? } — "On hold — customer thinking"
router.post('/sales/quotations/:id/hold', validateQuotationHold, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await holdQuotation(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/sales/quotations/:id/resume — back to the active list
router.post('/sales/quotations/:id/resume', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await resumeQuotation(req.user, req.params.id, req) });
}));

// @route  POST /staff/sales/quotations/:id/approval/request { reason } — discount above 10%: ask the GTM head / an admin
router.post('/sales/quotations/:id/approval/request', validateApprovalRequest, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await requestApproval(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/sales/quotations/:id/approval/decide { decision: approve|reject, note?, priceKey? } — GTM head (own team) / admin
router.post('/sales/quotations/:id/approval/decide', validateApprovalDecision, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, quotation: await decideApproval(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/sales/quotations/:id/accept — customer agreed → the order (no link yet)
router.post('/sales/quotations/:id/accept', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, ...(await acceptQuotation(req.user, req.params.id, req)) });
}));

router.get('/sales/quotations/:id/pdf', validateQuotationIdParam, validateRequest, asyncHandler(async (req, res) => {
  sendPdf(res, await getQuotationDocument(req.user, req.params.id));
}));

// ── Payment on a quotation-first order, in parts (salesPaymentService) ─────

// @route  POST /staff/sales/orders/:id/payment-parts { amounts: [rupees…] }
router.post('/sales/orders/:id/payment-parts', validatePaymentParts, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, payment: await requestPayment(req.user, req.params.id, req.body.amounts, req) });
}));

router.post('/sales/orders/:id/payment-parts/:partId/cancel', validatePaymentPartParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, payment: await cancelPart(req.user, req.params.id, req.params.partId, req) });
}));

// @route  GET /staff/sales/orders/:id/payment-request — PDF: every waiting part with its link + QR
router.get('/sales/orders/:id/payment-request', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  sendPdf(res, await getPaymentRequestPdf(req.user, req.params.id));
}));

// @route  GET /staff/sales/orders?view=active|on_hold&q=&paid=&seller=&from=&to=&min=&max=&sort=&cursor=
// — own orders (member) / all (head)
router.get('/sales/orders', validateSalesOrderList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listSalesOrders(req.user, req.query)) });
}));

// @route  POST /staff/sales/orders/:id/hold { until?, note? } — "On hold — customer thinking"
router.post('/sales/orders/:id/hold', validateOrderHold, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await holdSalesOrder(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/sales/orders/:id/resume — back to the active list
router.post('/sales/orders/:id/resume', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await resumeSalesOrder(req.user, req.params.id, req) });
}));

// @route  POST /staff/sales/orders/:id/payment-link — issue a new link (old one retired)
// @route  GET /staff/sales/orders/:id — one order (to start a new order for the same customer)
router.get('/sales/orders/:id', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await getSalesOrder(req.user, req.params.id) });
}));

// @route  PATCH /staff/sales/orders/:id/shipping-address { address, was?, reason }
// Correct name / numbers / street / city before dispatch: the seller's own order, or any for
// the GTM head. No money, product or PIN code (services/orderAddressService.js).
router.patch('/sales/orders/:id/shipping-address', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await editSalesOrderDelivery(req.user, req.params.id, req.body || {}, req) });
}));

// @route  GET /staff/sales/orders/:id/quotation — the quotation PDF (seller, sales head, admin)
router.get('/sales/orders/:id/quotation', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, filename } = await getQuotationPdf(req.user, req.params.id);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${filename}"`,
    // Customer names, phone and prices: never cached by a browser or a proxy.
    'Cache-Control': 'private, no-store',
    'Content-Length': buffer.length,
  });
  res.send(buffer);
}));

// @route  GET /staff/orders/:id/order-summary — the paid order's summary PDF (the one the
//         customer was emailed), for staff who can open this order, to forward on WhatsApp.
//         Not a tax invoice. Read-only: sends no email, writes nothing.
router.get('/orders/:id/order-summary', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { pdf, filename } = await staffOrderSummary(req.user, req.params.id);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${filename}"`,
    // Customer name, address and prices: never cached by a browser or a proxy.
    'Cache-Control': 'private, no-store',
    'Content-Length': pdf.length,
  });
  res.send(pdf);
}));

router.post('/sales/orders/:id/payment-link', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reissuePaymentLink(req.user, req.params.id, req)) });
}));

// @route  POST /staff/sales/orders/:id/cancel — cancel an UNPAID order
router.post('/sales/orders/:id/cancel', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await cancelUnpaidSalesOrder(req.user, req.params.id, req) });
}));

// @route  GET /staff/orders/paid?cursor=&stage=processing|delivered&payment=all|paid|pay_later — paid sales
//         orders (accounts, procurement, operations, sales head). No stage = all.
router.get('/orders/paid', validatePaidOrdersQuery, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listPaidSalesOrders(req.user, req.query)) });
}));

// @route  GET /staff/orders/export?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv|xlsx
//         Every order created in the IST date range that this person's orders list
//         shows (services/orderExportService.js decides the scope and the GSTIN), one
//         row each, streamed. Range capped at a year; 404 NO_ORDERS when it is empty.
//         &match=list&stage=&payment=&q=&source=&min=&max= — only the orders the paid list
//         shows with those filters, dated the way that list is.
router.get('/orders/export', orderExportRateLimit, validateOrderExport, validateRequest, asyncHandler(async (req, res) => {
  const scope = orderExport.exportScopeFor(req.user); // 403 first: never say what exists to someone who can't see it
  const range = orderExport.parseExportRange(req.query);
  const format = orderExport.parseExportFormat(req.query.format);
  const queries = req.query.match === 'list'
    ? await orderExport.exportListQuery(req.user, scope, range, req.query)
    : orderExport.exportQuery(scope, range);
  if (!(await orderExport.hasOrders(queries))) {
    return res.status(404).json({ success: false, code: 'NO_ORDERS', message: 'No orders in this date range.' });
  }
  res.status(200);
  res.set({
    'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${orderExport.exportFileName(range, format)}"`,
    // Customer names, phones and money: never cached by a browser or a proxy.
    'Cache-Control': 'private, no-store',
  });
  const started = Date.now();
  try {
    const counts = await orderExport.writeOrderExport(res, { queries, scope, format });
    auditLogger.logAction(req, 'EXPORT', 'Order', null, {
      format, from: range.from, to: range.to, scope: scope.name, ...(req.query.match === 'list' ? { list: req.query.stage || 'paid', payment: req.query.payment || 'paid' } : {}), ...counts, ms: Date.now() - started,
    });
  } catch (err) {
    // Headers are gone, so no JSON error is possible: cut the connection so the
    // browser reports a failed download instead of saving a truncated file.
    console.error(`[order-export] failed after ${Date.now() - started}ms (request ${req.id}):`, err.message);
    res.destroy(err);
  }
}));

// ── Personal order pins (services/orderPinService.js) ───────────────────────

// @route  GET /staff/pins — my pinned order ids, newest pin first, and the cap
router.get('/pins', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listPins(req.user)) });
}));

// @route  POST /staff/orders/:id/pin — keep this order on top of MY lists (max 5)
router.post('/orders/:id/pin', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pinOrder(req.user, req.params.id)) });
}));

// @route  DELETE /staff/orders/:id/pin
router.delete('/orders/:id/pin', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await unpinOrder(req.user, req.params.id)) });
}));

// ── Crediting a website order to a salesman (admin, marketing) ──────────────

// @route  GET /staff/attribution/orders?cursor= — paid website orders, newest first
router.get('/attribution/orders', validateAttributionList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listWebsiteOrders(req.user, { cursor: req.query.cursor })) });
}));

// @route  GET /staff/attribution/sellers — who an order can be credited to
router.get('/attribution/sellers', asyncHandler(async (req, res) => {
  res.json({ success: true, sellers: await listSellers(req.user) });
}));

// @route  GET /staff/attribution/orders/:id — one order (null when not a paid website order)
router.get('/attribution/orders/:id', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await getWebsiteOrder(req.user, req.params.id) });
}));

// @route  PUT /staff/attribution/orders/:id — multipart: salesUserId, expectedSalesUserId ('' = no one), changeId, note?, proof files
router.put('/attribution/orders/:id', concurrentUploadGuard, attachmentSizeGuard, uploadCreditProof, handleAttachmentError,
  validateSetSeller, validateRequest, asyncHandler(async (req, res) => {
    res.json({ success: true, order: await setSeller(req.user, req.params.id, req.body, req.files || [], req) });
  }));

// @route  GET /staff/attribution/orders/:id/proof/:fileId — one proof file (private)
router.get('/attribution/orders/:id/proof/:fileId', validateCreditProofFile, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await getProofFile(req.user, req.params.id, req.params.fileId);
  const inline = contentType === 'application/pdf' || contentType.startsWith('image/');
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// ── Bank transfers (scope enforced in bankTransferService) ──────────────────

// @route  POST /staff/sales/orders/:id/pay-details — multipart: method (bank|upi_qr|other), bank(JSON)?, upiId?, note?, qr(image)?
//         The bank / GPay QR / other way the customer is told to pay. Unpaid orders only.
router.post('/sales/orders/:id/pay-details', concurrentUploadGuard, attachmentSizeGuard, uploadPayDetailsQr, handleAttachmentError,
  validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
    const qr = req.files?.qr?.[0] || null;
    res.json({ success: true, order: await setPayDetails(req.user, req.params.id, req.body, qr, req) });
  }));

// @route  GET /staff/sales/orders/:id/pay-details/qr — the saved QR image (private)
router.get('/sales/orders/:id/pay-details/qr', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, contentType } = await readPayDetailsQr(req.user, req.params.id);
  res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(buffer);
}));

// @route  POST /staff/sales/orders/:id/bank-transfer — multipart: amount, reference, paidOn, note?, proof (1–20)
router.post('/sales/orders/:id/bank-transfer', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError,
  validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, transfer: await recordBankTransfer(req.user, req.params.id, req.body, req.files || [], req) });
  }));

// @route  GET /staff/bank-transfers?status=pending|confirmed|rejected|withdrawn|all&q=&seller=&dateOf=paid|recorded&from=&to=&min=&max=&sort=&cursor=
router.get('/bank-transfers', validateBankTransferList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listBankTransfers(req.user, req.query)) });
}));

// @route  GET /staff/bank-transfers/filter-options — the list's "Salesman" choices (before /:id)
router.get('/bank-transfers/filter-options', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await transferFilterOptions(req.user)) });
}));

// @route  PUT /staff/bank-transfers/:id { payments?: [{ reference, amount, paidOn }], reference?, paidOn?, note? } — correct one
router.put('/bank-transfers/:id', validateBankTransferId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await editBankTransfer(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/bank-transfers/:id/withdraw { note? } — GTM takes back one recorded by mistake (30 min)
router.post('/bank-transfers/:id/withdraw', validateBankTransferId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await withdrawBankTransfer(req.user, req.params.id, req.body, req) });
}));

// @route  GET /staff/bank-transfers/:id
router.get('/bank-transfers/:id', validateBankTransferId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await getBankTransfer(req.user, req.params.id) });
}));

// @route  GET /staff/bank-transfers/:id/details — the transfer with its customer and order (read-only)
router.get('/bank-transfers/:id/details', validateBankTransferId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await getBankTransferDetails(req.user, req.params.id) });
}));

// @route  GET /staff/bank-transfers/:id/files/:fileId — a screenshot (private)
router.get('/bank-transfers/:id/files/:fileId', validateBankTransferFile, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await getTransferFile(req.user, req.params.id, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// @route  POST /staff/bank-transfers/:id/confirm — accounts, admin: the money is in the bank
router.post('/bank-transfers/:id/confirm', validateBankTransferId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await confirmBankTransfer(req.user, req.params.id, req) });
}));

// @route  POST /staff/bank-transfers/:id/reject { note } — accounts, admin
router.post('/bank-transfers/:id/reject', validateBankTransferReject, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await rejectBankTransfer(req.user, req.params.id, req.body, req) });
}));

// ── B2B / B2C check (scope enforced in salesTypeService: approve = accounts, admin) ─

// @route  GET /staff/sales-type-checks?view=check|b2b_unpaid|approved&cursor= — accounts, admin, GTM head
router.get('/sales-type-checks', validateSalesTypeList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await salesType.listSalesTypeChecks(req.user, req.query)) });
}));

// @route  POST /staff/orders/:id/sales-type-check { note } — accounts, admin: approve B2B / B2C
router.post('/orders/:id/sales-type-check', validateSalesTypeApprove, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await salesType.approveSalesType(req.user, req.params.id, { note: req.body.note }, req)) });
}));

// @route  POST /staff/orders/:id/sales-type-change { to, reason, buyer? } — accounts, admin:
//         change B2B ↔ B2C after the check; kept in the order's history
router.post('/orders/:id/sales-type-change', validateSalesTypeChange, validateRequest, asyncHandler(async (req, res) => {
  const { to, reason, buyer } = req.body;
  res.json({ success: true, ...(await salesType.changeSalesType(req.user, req.params.id, { to, reason, buyer }, req)) });
}));

// ── Customer accounts: business (B2B) / personal (B2C) — owner 2026-11-30 ─
// Scope enforced in customerTypeService (accounts team + admin; everyone else 403).

// @route  GET /staff/customers?q=&filter=all|business|personal|likely_business&cursor=&limit=
router.get('/customers', asyncHandler(async (req, res) => {
  const { q, filter, cursor, limit } = req.query;
  res.json({ success: true, ...(await customerType.listCustomers(req, {
    q: typeof q === 'string' ? q : '',
    filter: typeof filter === 'string' && filter ? filter : 'all',
    cursor: typeof cursor === 'string' ? cursor : undefined,
    limit,
  })) });
}));

// @route  GET /staff/customers/:id — one customer + their change history
router.get('/customers/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, customer: await customerType.getCustomer(req, req.params.id) });
}));

// @route  PUT /staff/customers/:id/account-type { accountType, business?, reason, expectedType }
router.put('/customers/:id/account-type', asyncHandler(async (req, res) => {
  res.json({ success: true, customer: await customerType.setCustomerTypeByStaff(req, req.params.id, req.body || {}) });
}));

// ── Ship before payment (scope enforced in payLaterService: approve = admin, accounts) ─

// @route  GET /staff/orders/:id/pay-later — can the admin turn it on here, or its state
router.get('/orders/:id/pay-later', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await payLater.payLaterOptionFor(req.user, req.params.id)) });
}));

// @route  POST /staff/orders/:id/pay-later { reason } — admin / accounts: ship an order before payment
router.post('/orders/:id/pay-later', validatePayLaterApprove, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await payLater.approvePayLater(req.user, req.params.id, { reason: req.body.reason }, req)) });
}));

// @route  POST /staff/orders/:id/pay-later/link — make a Razorpay link by hand (nothing is sent to the customer)
router.post('/orders/:id/pay-later/link', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await payLater.createPayLaterLink(req.user, req.params.id, req)) });
}));

// @route  GET /staff/pay-later?view=due|paid&cursor= — accounts, admin, GTM head
router.get('/pay-later', validatePayLaterList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await payLater.listPayLater(req.user, req.query)) });
}));

// ── Extra charges on paid orders (scope enforced in orderExtraChargeService) ─

// @route  GET /staff/orders/:id/extra-charges — the order's extras and the server's sum
router.get('/orders/:id/extra-charges', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await extraCharges.listForOrder(req.user, req.params.id)) });
}));

// @route  POST /staff/orders/:id/extra-charges { amount, reason, customerConfirmed, clientKey } — GTM
router.post('/orders/:id/extra-charges', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { amount, reason, customerConfirmed, clientKey } = req.body;
  res.status(201).json({ success: true, extra: await extraCharges.requestExtra(req.user, req.params.id, { amount, reason, customerConfirmed, clientKey }, req) });
}));

// @route  GET /staff/extra-charges?tab=awaiting_accounts|approved|paid|refund_due|closed&cursor=
router.get('/extra-charges', validateExtraChargeList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await extraCharges.listExtras(req.user, req.query)) });
}));

// @route  PUT /staff/extra-charges/:id { amount?, reason?, editReason? } — until Accounts has decided.
//         editReason: why, required when the person did not raise the charge (Accounts, admin).
router.put('/extra-charges/:id', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  const { amount, reason, editReason } = req.body;
  res.json({ success: true, extra: await extraCharges.editExtra(req.user, req.params.id, { amount, reason, editReason }, req) });
}));

for (const [action, handler] of [
  ['cancel', extraCharges.cancelExtra],
  ['approve', extraCharges.approveExtra],
  ['reject', extraCharges.rejectExtra],
]) {
  // @route  POST /staff/extra-charges/:id/cancel|approve|reject { note? }
  router.post(`/extra-charges/:id/${action}`, validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
    res.json({ success: true, extra: await handler(req.user, req.params.id, { note: req.body.note }, req) });
  }));
}

// @route  POST /staff/extra-charges/:id/payment-link — Razorpay link (SMS + email from Razorpay)
router.post('/extra-charges/:id/payment-link', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, extra: await extraCharges.sendPaymentLink(req.user, req.params.id, req) });
}));

// @route  POST /staff/extra-charges/:id/bank-transfer — multipart: amount, reference, paidOn, note?, proof
router.post('/extra-charges/:id/bank-transfer', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError,
  validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, transfer: await recordExtraChargeTransfer(req.user, req.params.id, req.body, req.files || [], req) });
  }));

// @route  POST /staff/extra-charges/:id/refund { method?, offlineMethod?, reference?, paidAt? } — admin
router.post('/extra-charges/:id/refund', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  const { method, offlineMethod, reference, paidAt } = req.body;
  res.json({ success: true, extra: await extraCharges.refundExtra(req.user, req.params.id, { method, offlineMethod, reference, paidAt }, req) });
}));

// @route  GET /staff/extra-charges/:id/receipt — the PDF, once paid
router.get('/extra-charges/:id/receipt', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  const { pdf, filename } = await extraCharges.staffReceipt(req.user, req.params.id);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store' });
  res.send(pdf);
}));

// ── Money already received outside the website (admin / Marketing head / Accounts) ─

// @route  POST /staff/orders/:id/extra-received — multipart: amount, purpose, item?, reason, receivedOn, reference?, clientKey, proof (1–3)
router.post('/orders/:id/extra-received', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError,
  validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
    const { amount, purpose, item, reason, receivedOn, reference, clientKey } = req.body; // nothing else is read
    const { extra, created } = await extraReceived.recordReceived(req.user, req.params.id, { amount, purpose, item, reason, receivedOn, reference, clientKey }, req.files || [], req);
    res.status(created ? 201 : 200).json({ success: true, extra });
  }));

// ── Price corrections: money sent back on a live order for one product (a missed offer,
//    a wrong price). The order is never rewritten; services/priceCorrectionService.js has
//    the rules. Only the named fields are read from each body.

// @route  GET /staff/price-corrections?tab=approval|to_pay&cursor= — Accounts / admin queue
router.get('/price-corrections', validatePriceCorrectionQueue, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await priceCorrections.listQueue(req.user, { tab: req.query.tab, cursor: req.query.cursor })) });
}));

// @route  GET /staff/orders/:id/price-corrections — the order's corrections + what each line can still take
router.get('/orders/:id/price-corrections', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await priceCorrections.listForOrder(req.user, req.params.id)) });
}));

// @route  POST /staff/orders/:id/price-corrections { amount, lineId, reason, note, clientKey } — admin / Accounts / Marketing head
router.post('/orders/:id/price-corrections', validatePriceCorrectionRaise, validateRequest, asyncHandler(async (req, res) => {
  const { amount, lineId, reason, note, clientKey } = req.body;
  const { correction, created } = await priceCorrections.raise(req.user, req.params.id, { amount, lineId, reason, note, clientKey }, req);
  res.status(created ? 201 : 200).json({ success: true, correction });
}));

// @route  POST /staff/orders/:id/price-corrections/:correctionId/approve { note? } — Accounts (any amount) / admin
router.post('/orders/:id/price-corrections/:correctionId/approve', validatePriceCorrectionId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await priceCorrections.approve(req.user, req.params.id, req.params.correctionId, { note: req.body.note }, req)) });
}));

// @route  POST /staff/orders/:id/price-corrections/:correctionId/reject { note } — Accounts / admin
router.post('/orders/:id/price-corrections/:correctionId/reject', validatePriceCorrectionId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await priceCorrections.reject(req.user, req.params.id, req.params.correctionId, { note: req.body.note }, req)) });
}));

// @route  POST /staff/orders/:id/price-corrections/:correctionId/cancel { reason } — the raiser while it waits; Accounts / admin until paid
router.post('/orders/:id/price-corrections/:correctionId/cancel', validatePriceCorrectionId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await priceCorrections.cancel(req.user, req.params.id, req.params.correctionId, { reason: req.body.reason }, req)) });
}));

// @route  POST /staff/orders/:id/price-corrections/:correctionId/pay { method, reference, paidAt?, creditNoteNo? }
//         — Accounts (any amount) / admin: record how the money went back. Sends nothing to the gateway.
router.post('/orders/:id/price-corrections/:correctionId/pay', validatePriceCorrectionPay, validateRequest, asyncHandler(async (req, res) => {
  const { method, reference, paidAt, creditNoteNo } = req.body;
  res.json({ success: true, ...(await priceCorrections.pay(req.user, req.params.id, req.params.correctionId, { method, reference, paidAt, creditNoteNo }, req)) });
}));

// @route  GET /staff/extra-received?from=YYYY-MM-DD&to=YYYY-MM-DD&cursor= — the summary (admin, accounts, marketing)
router.get('/extra-received', validateExtraReceivedList, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await extraReceived.listReceived(req.user, req.query)) });
}));

// @route  POST /staff/extra-charges/:id/received — multipart edit of a "money received" entry:
//         rev (required), amount?, purpose?, item?, reason?, receivedOn?, reference?, proof (0–3 more)
router.post('/extra-charges/:id/received', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError,
  validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
    const { rev, amount, purpose, item, reason, receivedOn, reference } = req.body; // nothing else is read
    res.json({ success: true, extra: await extraReceived.editReceived(req.user, req.params.id, { rev, amount, purpose, item, reason, receivedOn, reference }, req.files || [], req) });
  }));

// @route  POST /staff/extra-charges/:id/price-change { item? } — admin / Marketing head / Accounts:
//         a paid extra charge becomes a price change on one product line (or moves to another line)
router.post('/extra-charges/:id/price-change', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, extra: await extraReceived.makePriceChange(req.user, req.params.id, { item: req.body.item }, req) });
}));

// @route  POST /staff/extra-charges/:id/void { reason } — admin / Marketing head / Accounts: a wrong "money received" entry
router.post('/extra-charges/:id/void', validateExtraChargeId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, extra: await extraReceived.voidReceived(req.user, req.params.id, { reason: req.body.reason }, req) });
}));

// @route  GET /staff/extra-charges/:id/proof/:fileId — the payment screenshot (private)
router.get('/extra-charges/:id/proof/:fileId', validateExtraChargeFile, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await extraReceived.receivedProof(req.user, req.params.id, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// ── Team workflow (scope enforced in teamWorkflowService) ───────────────────

// @route  GET /staff/work?queue=procurement|decisions|refunds|deliveries&cursor=
router.get('/work', validateWorkQueue, validateRequest, asyncHandler(async (req, res) => {
  const { queue, cursor, q, step, source, sort, eta, from, to, min, max } = req.query;
  // Staff-only parcel notes (expected date, reason for overdue): never cached anywhere.
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await listQueue(req.user, queue, { cursor, q, step, source, sort, eta, from, to, min, max })) });
}));

// @route  GET /staff/work/orders/:id — one order, with the actions this person may take
router.get('/work/orders/:id', validateWorkOrder, validateRequest, asyncHandler(async (req, res) => {
  // Staff-only parcel notes (expected date, reason for overdue): never cached anywhere.
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, order: await getWorkOrder(req.user, req.params.id) });
}));

// @route  GET /staff/work/orders/:id/parcels/:shipmentId/photo — supplier proof (private)
const sendProof = (res, { buffer, contentType, name }) => {
  res.setHeader('Content-Type', contentType);
  if (name) res.setHeader('Content-Disposition', `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
};

router.get('/work/orders/:id/parcels/:shipmentId/photo', validateWorkParcel, validateRequest, asyncHandler(async (req, res) => {
  sendProof(res, await getProofPhoto(req.user, req.params.id, req.params.shipmentId));
}));

// @route  GET /staff/work/orders/:id/parcels/:shipmentId/photos/:photoId — one proof of several (private; 'legacy' = the old single photo)
router.get('/work/orders/:id/parcels/:shipmentId/photos/:photoId', validateWorkParcelPhoto, validateRequest, asyncHandler(async (req, res) => {
  sendProof(res, await getProofPhoto(req.user, req.params.id, req.params.shipmentId, req.params.photoId));
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/stock  { stock, supplierName? } — procurement
router.post('/work/orders/:id/lines/:itemId/stock', validateStockUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await setStock(req.user, req.params.id, req.params.itemId, req.body, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/payment  { initiated: boolean } — procurement
router.post('/work/orders/:id/lines/:itemId/payment', validatePaymentInitiated, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await setPaymentInitiated(req.user, req.params.id, req.params.itemId, req.body, req) });
}));

// @route  POST /staff/work/orders/:id/ships-from  { rev, places: [{ itemId, own? | supplierName, city }] } — procurement confirms the city the customer reads
router.post('/work/orders/:id/ships-from', validateShipsFrom, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await confirmShipsFrom(req.user, req.params.id, req.body, req) });
}));

// @route  PUT /staff/work/orders/:id/parcels/:shipmentId  multipart: courierCode?, courierName?, courierUrl?, trackingNumber?, photo[]?, removePhotoIds(JSON)? — correct dispatch details (30 min)
router.put(
  '/work/orders/:id/parcels/:shipmentId',
  concurrentUploadGuard,
  attachmentSizeGuard,
  uploadProofPhotos,
  handleAttachmentError,
  validateEditParcel,
  validateRequest,
  asyncHandler(async (req, res) => {
    const { courierCode, courierName, courierUrl, trackingNumber, removePhotoIds } = req.body;
    res.json({ success: true, order: await editShipment(req.user, req.params.id, req.params.shipmentId, { courierCode, courierName, courierUrl, trackingNumber, removePhotoIds }, req.files || [], req) });
  }),
);

// @route  POST /staff/work/orders/:id/ship  multipart: partId? (one supplier part), photo[] (1–20), itemIds?, courierCode?, courierName?, courierUrl?, trackingNumber? — procurement
router.post(
  '/work/orders/:id/ship',
  concurrentUploadGuard,
  attachmentSizeGuard,
  uploadProofPhotos,
  handleAttachmentError,
  validateShipWithProof,
  validateRequest,
  asyncHandler(async (req, res) => {
    const { itemIds = [], courierCode, courierName, courierUrl, trackingNumber, partId } = req.body;
    res.json({ success: true, order: await shipWithProof(req.user, req.params.id, { itemIds, courierCode, courierName, courierUrl, trackingNumber, partId }, req.files || [], req) });
  }),
);

// @route  POST /staff/work/orders/:id/dispatch-own  multipart: courierCode?, courierName, courierUrl?, trackingNumber, itemIds?, photo[]? — procurement, our own warehouse
router.post(
  '/work/orders/:id/dispatch-own',
  concurrentUploadGuard,
  attachmentSizeGuard,
  uploadProofPhotos,
  handleAttachmentError,
  validateDispatchOwnStock,
  validateRequest,
  asyncHandler(async (req, res) => {
    const { itemIds = [], courierCode, courierName, courierUrl, trackingNumber } = req.body;
    res.json({ success: true, order: await dispatchOwnStock(req.user, req.params.id, { itemIds, courierCode, courierName, courierUrl, trackingNumber }, req.files || [], req) });
  }),
);

// ── Supplier parts: one item from several suppliers / change a supplier with a reason (procurement) ──

// @route  POST /staff/work/orders/:id/lines/:itemId/parts  { supplierName, what? }
router.post('/work/orders/:id/lines/:itemId/parts', validateAddSupplierPart, validateRequest, asyncHandler(async (req, res) => {
  const { supplierName, what } = req.body;
  res.json({ success: true, order: await supplierParts.addSupplierPart(req.user, req.params.id, req.params.itemId, { supplierName, what }, req) });
}));

// @route  PATCH /staff/work/orders/:id/lines/:itemId/parts/:partId  { what?, supplierName? (only before any payment) }
router.patch('/work/orders/:id/lines/:itemId/parts/:partId', validateEditSupplierPart, validateRequest, asyncHandler(async (req, res) => {
  const { supplierName, what } = req.body;
  res.json({ success: true, order: await supplierParts.editSupplierPart(req.user, req.params.id, req.params.itemId, req.params.partId, { supplierName, what }, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/parts/:partId/change  { supplierName, what?, reasonCode, reasonNote? }
router.post('/work/orders/:id/lines/:itemId/parts/:partId/change', validateChangeSupplier, validateRequest, asyncHandler(async (req, res) => {
  const { supplierName, what, reasonCode, reasonNote } = req.body;
  res.json({ success: true, order: await supplierParts.changeSupplier(req.user, req.params.id, req.params.itemId, req.params.partId, { supplierName, what, reasonCode, reasonNote }, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/parts/:partId/review  { decision: 'approve'|'reject', note? (reject: required) } — accounts
router.post('/work/orders/:id/lines/:itemId/parts/:partId/review', validateReviewSupplierChange, validateRequest, asyncHandler(async (req, res) => {
  const { decision, note } = req.body;
  res.json({ success: true, order: await supplierParts.reviewSupplierChange(req.user, req.params.id, req.params.itemId, req.params.partId, { decision, note }, req) });
}));

// @route  GET /staff/work/supplier-changes/pending?after=  — accounts' "Waiting for your approval": supplier changes
router.get('/work/supplier-changes/pending', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await supplierParts.pendingSupplierChanges(req.user, req.query)) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/parts/:partId/remove  { note? } — a part added by mistake, never paid
router.post('/work/orders/:id/lines/:itemId/parts/:partId/remove', validateRemoveSupplierPart, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await supplierParts.removeSupplierPart(req.user, req.params.id, req.params.itemId, req.params.partId, { note: req.body.note }, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/undo-stock — take back In Stock / Out of Stock (30 min)
router.post('/work/orders/:id/lines/:itemId/undo-stock', validateWorkLineOnly, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await undoStock(req.user, req.params.id, req.params.itemId, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/undo-decision — take back the customer's decision (30 min)
router.post('/work/orders/:id/lines/:itemId/undo-decision', validateWorkLineOnly, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await undoDecision(req.user, req.params.id, req.params.itemId, req) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/decision  { decision: wait|refund, note? } — sales
router.post('/work/orders/:id/lines/:itemId/decision', validateCustomerDecision, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await recordDecision(req.user, req.params.id, req.params.itemId, req.body, req) });
}));

// ── Changing an out-of-stock product (services/productChangeService.js has the rules) ──

// @route  GET /staff/orders/:id/product-changes — every change on the order (anyone who may open it)
router.get('/orders/:id/product-changes', validateOrderIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await productChanges.listForOrder(req.user, req.params.id)) });
}));

// @route  GET /staff/work/change-product/search?q= — Marketing head: the new product, with today's prices
router.get('/work/change-product/search', validateSalesProductSearch, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, products: await productChanges.searchProducts(req.user, req.query.q) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/change-product/preview { product, variantId?, quantity, absorb? } — Marketing head; writes nothing
router.post('/work/orders/:id/lines/:itemId/change-product/preview', validateProductChangeLine, validateRequest, asyncHandler(async (req, res) => {
  const { product, variantId, quantity, absorb } = req.body;
  res.json({ success: true, preview: await productChanges.preview(req.user, req.params.id, req.params.itemId, { product, variantId, quantity, absorb }) });
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/change-product — Marketing head. multipart: product, variantId?, quantity,
//         expectedDifference, absorb?, absorbReason?, agreedHow, agreedAt, agreedNote?, clientKey, proof (0–3)
router.post('/work/orders/:id/lines/:itemId/change-product', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError,
  validateProductChangeLine, validateRequest, asyncHandler(async (req, res) => {
    const { product, variantId, quantity, expectedDifference, absorb, absorbReason, agreedHow, agreedAt, agreedNote, clientKey } = req.body;
    const { change, created } = await productChanges.change(req.user, req.params.id, req.params.itemId,
      { product, variantId, quantity, expectedDifference, absorb, absorbReason, agreedHow, agreedAt, agreedNote, clientKey }, req.files || [], req);
    res.status(created ? 201 : 200).json({ success: true, change });
  }));

// @route  POST /staff/orders/:id/product-changes/:changeId/settle { action: absorb|undo, reason } — Marketing head, while the customer has not paid
router.post('/orders/:id/product-changes/:changeId/settle', validateProductChangeId, validateRequest, asyncHandler(async (req, res) => {
  const { action, reason } = req.body;
  res.json({ success: true, ...(await productChanges.settle(req.user, req.params.id, req.params.changeId, { action, reason }, req)) });
}));

// @route  GET /staff/orders/:id/product-changes/:changeId/proof/:fileId — the screenshot (private)
router.get('/orders/:id/product-changes/:changeId/proof/:fileId', validateProductChangeFile, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await productChanges.proofFile(req.user, req.params.id, req.params.changeId, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// @route  POST /staff/work/orders/:id/lines/:itemId/refund  { approve, note? } — accounts
router.post('/work/orders/:id/lines/:itemId/refund', validateRefundReview, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await reviewRefund(req.user, req.params.id, req.params.itemId, req.body, req) });
}));

// @route  POST /staff/work/orders/:id/refunds/:cancellationId/send — accounts: retry a refund that failed
router.post('/work/orders/:id/refunds/:cancellationId/send', validateRefundRetry, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await retryRefund(req.user, req.params.id, req.params.cancellationId, req) });
}));

// @route  POST /staff/work/orders/:id/refunds/:cancellationId/mark-refunded  { offlineMethod, reference, paidAt?, amount? }
//         admin, accounts, marketing head: the money went back outside the website
router.post('/work/orders/:id/refunds/:cancellationId/mark-refunded', validateRefundMarkPaid, validateRequest, asyncHandler(async (req, res) => {
  const { offlineMethod, reference, paidAt, amount } = req.body;
  res.json({ success: true, order: await markRefunded(req.user, req.params.id, req.params.cancellationId, { offlineMethod, reference, paidAt, amount }, req) });
}));

// @route  POST /staff/work/orders/:id/refunds/:cancellationId/mark-not-refunded  { reason }
//         admin, accounts, marketing head: a refund recorded by hand was a mistake
router.post('/work/orders/:id/refunds/:cancellationId/mark-not-refunded', validateRefundMarkUnpaid, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await markNotRefunded(req.user, req.params.id, req.params.cancellationId, { reason: req.body.reason }, req) });
}));

// @route  POST /staff/work/orders/:id/delivered  { shipmentId? } — operations
router.post('/work/orders/:id/delivered', validateMarkDelivered, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await markDelivered(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/work/orders/:id/parcels/:shipmentId/steps  { status, note?, expectedSteps } — operations: courier progress
router.post('/work/orders/:id/parcels/:shipmentId/steps', validateParcelStep, validateRequest, asyncHandler(async (req, res) => {
  const { status, note, expectedSteps } = req.body;
  res.json({ success: true, order: await addParcelStep(req.user, req.params.id, req.params.shipmentId, { status, note, expectedSteps }, req) });
}));

// @route  PUT /staff/work/orders/:id/parcels/:shipmentId/eta  { date: 'YYYY-MM-DD', previousDate? } — procurement / operations: expected delivery date
router.put('/work/orders/:id/parcels/:shipmentId/eta', validateParcelEta, validateRequest, asyncHandler(async (req, res) => {
  const { date, previousDate } = req.body;
  res.json({ success: true, order: await setParcelEta(req.user, req.params.id, req.params.shipmentId, { date, previousDate }, req) });
}));

// @route  PUT /staff/work/orders/:id/parcels/:shipmentId/overdue-reason  { code, note?, expectedDate?, requestId? } (JSON, or multipart with one `file`)
//         — procurement / operations / admin: why it is overdue, optionally with a photo / PDF
router.put('/work/orders/:id/parcels/:shipmentId/overdue-reason', concurrentUploadGuard, attachmentSizeGuard, uploadOverdueReasonFile, handleAttachmentError,
  validateOverdueReason, validateRequest, asyncHandler(async (req, res) => {
    const { code, note, expectedDate, requestId } = req.body;
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, order: await setParcelOverdueReason(req.user, req.params.id, req.params.shipmentId, { code, note, expectedDate, requestId }, req, req.file || null) });
  }));

// @route  GET /staff/work/orders/:id/parcels/:shipmentId/overdue-files/:fileName — the file on an overdue reason (private, staff who see the order)
router.get('/work/orders/:id/parcels/:shipmentId/overdue-files/:fileName', validateOverdueReasonFile, validateRequest, asyncHandler(async (req, res) => {
  sendProof(res, await getOverdueReasonFile(req.user, req.params.id, req.params.shipmentId, req.params.fileName));
}));

// @route  POST /staff/work/orders/:id/undo-delivered  { shipmentId } — operations / admin: back in transit
router.post('/work/orders/:id/undo-delivered', validateUndoDelivered, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, order: await undoDelivered(req.user, req.params.id, req.body, req) });
}));

// ── Customer bank details for refunds / NEFT (never cards) ─────────────────────
// Reached through a quotation or an order the person may handle; masked, except
// for accounts / admin asking for ?reveal=1 (audit-logged).
// @route  GET    /staff/customer-bank/:kind(quotation|order)/:id
// @route  PUT    /staff/customer-bank/:kind/:id  { accountName, accountNumber, confirmAccountNumber?, ifsc, bankName? }
// @route  DELETE /staff/customer-bank/:kind/:id
router.get('/customer-bank/:kind/:id', validateCustomerBankRead, validateRequest, asyncHandler(async (req, res) => {
  const reveal = ['1', 'true'].includes(String(req.query.reveal || ''));
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await getBankAccount(req.user, req.params.kind, req.params.id, { reveal }, req)) });
}));
router.put('/customer-bank/:kind/:id', validateCustomerBankSave, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await saveBankAccount(req.user, req.params.kind, req.params.id, req.body, req)) });
}));
router.delete('/customer-bank/:kind/:id', validateCustomerBankRemove, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await removeBankAccount(req.user, req.params.kind, req.params.id, req)) });
}));

// ── Delivery-fee rate card (procurement keeps the courier rates) ────────────────
// Same service, validator, cache purge and audit log as Admin → Delivery fees.
// Procurement may change rates only; the on/off switches stay admin-only.
const procurementOrAdmin = (req, res, next) => {
  const u = req.user;
  if (u?.role === 'admin' || (u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.PROCUREMENT)) return next();
  return res.status(403).json({ success: false, message: 'Delivery fees are kept by procurement.' });
};

// @route  GET /staff/delivery-fees — procurement / admin
router.get('/delivery-fees', procurementOrAdmin, asyncHandler(async (_req, res) => {
  res.json({ success: true, config: await deliveryFeeService.getAdminDeliveryFeeConfig() });
}));

// @route  PUT /staff/delivery-fees  { …rate card without the switches } — procurement / admin
router.put('/delivery-fees', procurementOrAdmin, asyncHandler(async (req, res) => {
  const config = await deliveryFeeService.updateRateCard(req, req.body, { allowSwitches: req.user.role === 'admin' });
  res.json({ success: true, config });
}));

export default router;
