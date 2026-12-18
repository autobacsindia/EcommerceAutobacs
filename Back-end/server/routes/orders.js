import express from "express";
import { getOrderOverview } from "../services/orderOverviewService.js";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import { 
  validateOrder, 
  validateIdParam, 
  validateShipmentParams,
  validateOrderStatusUpdate, 
  validateOrderCancellation, 
  validateLineCancellation,
  validateBulkStatusUpdate, 
  validateBulkDelete,
  validateTrackingInfo,
  validateTrackingEvent,
  validatePaymentFailed,
  validatePagination,
  validateOrderAnalyticsQuery,
  validateOrderReturn,
  validateReturnStatusUpdate,
  validateRefundsQuery,
  validateAdminOrderQuery,
  validateOrderRefundBody,
  validateCancellationRefundBody,
  validateRefundRevert,
  validateCancellationRefundRevert
} from "../middleware/validationMiddleware.js";
import { protect, admin, adminOrMarketing, staffOrAdmin } from "../middleware/authMiddleware.js";
import { uploadPdfSingle, validatePdfUpload, handleMulterError } from "../middleware/uploadMiddleware.js";
import { checkoutRateLimit } from "../middleware/rateLimitMiddleware.js";
import { validateCancellation } from "../middleware/orderStatusMiddleware.js";
import { checkoutSessionKeepAlive, attachTokenRefreshInfo } from "../middleware/sessionKeepAlive.js";
import {
  getOrders,
  getRefunds,
  getOrderById,
  downloadInvoice,
  createOrder,
  createGuestOrder,
  createOfflineOrder,
  cancelOrder,
  downloadExtraChargeReceipt,
  processRefund,
  refundAll,
  checkRazorpayRefunds,
  revertOfflineRefund,
  revertCancellationOfflineRefund,
  cancelPayment,
  markPaymentFailed,
  deleteOrder,
  updateOrderStatus,
  getShipments,
  updateOrderShippingAddress,
  createShipment,
  getCancellations,
  createCancellation,
  refundCancellation,
  markShipmentDelivered,
  dispatchShipment,
  markShipmentLost,
  bulkUpdateStatus,
  bulkDeleteOrders,
  getStatusHistory,
  getValidTransitions,
  getStatusStats,
  getFulfillmentMetrics,
  addTracking,
  getTracking,
  addTrackingEvent,
  trackByNumber,
  getCarriers,
  simulateTracking,
  getTrackingStats,
  getAllOrdersAdmin,
  submitReturnRequest,
  getReturnRequest,
  updateReturnStatus
} from "../controllers/orderController.js";
import { getTransfers, getTransferOptions, postTransfer, postUndoTransfer } from '../controllers/orderTransferController.js';

const router = express.Router();

// Apply session keep-alive middleware to checkout routes (order creation)
router.use(checkoutSessionKeepAlive);
router.use(attachTokenRefreshInfo);

// @route   GET /orders
// @desc    Get all orders for logged-in user with pagination
// @access  Private
router.get("/", protect, validatePagination, asyncHandler(getOrders));

// @route   GET /orders/refunds
// @desc    Get all refunds (orders with refundDetails)
// @access  Private/Admin
router.get("/refunds", protect, admin, validateRefundsQuery, asyncHandler(getRefunds));

// @route   GET /orders/:id
// @desc    Get order by ID
// @access  Private
router.get("/:id", protect, validateIdParam, asyncHandler(getOrderById));

// @route   GET /orders/:id/order-summary
// @desc    Download the ORDER SUMMARY PDF (owner or admin). The website issues no
//          invoices; Accounts send the GST invoice after dispatch.
// @access  Private
router.get("/:id/order-summary", protect, validateIdParam, asyncHandler(downloadInvoice));
// Old path, kept for app builds already on phones. Serves the same order summary.
router.get("/:id/invoice", protect, validateIdParam, asyncHandler(downloadInvoice));

// Admin: the whole order in one read-only answer (money, timeline, linked records).
router.get("/:id/overview", protect, admin, validateIdParam, asyncHandler(async (req, res) => {
  res.json({ success: true, overview: await getOrderOverview(req.user, req.params.id) });
}));
// @route   GET /orders/:id/extra-charges/:extraId/receipt — the customer's own
router.get("/:id/extra-charges/:extraId/receipt", protect, validateIdParam, asyncHandler(downloadExtraChargeReceipt));

// @route   POST /orders
// @desc    Create new order from cart
// @access  Private
router.post("/", protect, validateOrder, asyncHandler(createOrder));

// @route   POST /orders/guest
// @desc    Create guest order (no authentication required)
// @access  Public
router.post("/guest", checkoutRateLimit, validateOrder, asyncHandler(createGuestOrder));

// @route   POST /orders/admin/offline
// @desc    Create an offline order for a closed sales deal (Admin only)
// @access  Private/Admin
router.post("/admin/offline", protect, admin, asyncHandler(createOfflineOrder));

// @route   PUT /orders/:id/cancel
// @desc    Cancel an order with validation and refund initiation
// @access  Private
router.put("/:id/cancel", protect, validateOrderCancellation, validateCancellation, asyncHandler(cancelOrder));

// @route   POST /orders/:id/refund
// @desc    Refund a cancelled, paid order (admin-triggered). `method: 'offline'` records
//          a payout already settled outside Razorpay instead of calling the gateway.
// @access  Private/Admin
router.post("/:id/refund", protect, admin, validateOrderRefundBody, asyncHandler(processRefund));

// @route   POST /orders/:id/refund-all
// @desc    Refund everything still owed on the order — whole-order or per cancelled
//          line — through the existing idempotent refund paths (Admin only)
// @access  Private/Admin
router.post("/:id/refund-all", protect, admin, validateIdParam, asyncHandler(refundAll));

// ── Transfer to another order (services/orderTransferService.js) ─────────────
// Money paid on this order and owed back as a refund is moved to another unpaid order
// of the same customer instead. Never calls Razorpay. Admin only.
router.get("/:id/transfers", protect, admin, validateIdParam, asyncHandler(getTransfers));
router.get("/:id/transfer-options", protect, admin, validateIdParam, asyncHandler(getTransferOptions));
router.post("/:id/transfer", protect, admin, validateIdParam, asyncHandler(postTransfer));
router.post("/:id/transfers/:transferId/undo", protect, admin, validateIdParam, asyncHandler(postUndoTransfer));

// @route   POST /orders/:id/refunds/check-razorpay
// @desc    Record refunds Razorpay holds that this order has no record of (read-only at Razorpay)
// @access  Admin, Accounts, Marketing head (checked in the handler)
router.post("/:id/refunds/check-razorpay", protect, staffOrAdmin, validateIdParam, asyncHandler(checkRazorpayRefunds));

// @route   POST /orders/:id/refund/revert
// @desc    Withdraw an OFFLINE refund record that was a mistake, putting the order back
//          to "refund due". Refuses for a refund that actually went through Razorpay —
//          gateway money cannot be un-refunded by a field write.
// @access  Private/Admin
router.post(
  "/:id/refund/revert",
  protect,
  admin,
  validateRefundRevert,
  asyncHandler(revertOfflineRefund)
);

// @route   PUT /orders/:id/payment-failed
// @desc    Mark order as failed due to payment failure
// @access  Private
router.put("/:id/payment-failed", protect, validatePaymentFailed, asyncHandler(markPaymentFailed));

// @route   PUT /orders/:id/payment-cancelled
// @desc    Customer cancelled the payment (popup dismissed) — payment-axis only
// @access  Private
router.put("/:id/payment-cancelled", protect, validateIdParam, asyncHandler(cancelPayment));

// @route   DELETE /orders/:id
// @desc    Delete an order (Only cancelled or failed orders)
// @access  Private
router.delete("/:id", protect, validateIdParam, asyncHandler(deleteOrder));

// @route   PUT /orders/:id/status
// @desc    Update order status with validation (Admin only)
// @access  Private/Admin
// Accepts an optional `slip` PDF (multipart) when shipping; multer passes plain
// JSON requests through untouched, so non-shipped updates are unaffected.
router.put(
  "/:id/status",
  protect,
  admin,
  uploadPdfSingle('slip'),
  handleMulterError,
  validatePdfUpload,
  validateOrderStatusUpdate,
  asyncHandler(updateOrderStatus)
);

// ── Split shipments ─────────────────────────────────────────────────────────
// An order can leave in several parcels, each with its own courier, AWB and
// delivery date. The order's `status` stays derived from these (see
// utils/orderFulfilment.js); these routes write the parcels themselves.

// @route   GET /orders/:id/shipments
// @desc    Parcels on an order + what is still to ship + the fulfilment label
// @access  Private (order owner or admin)
router.get("/:id/shipments", protect, validateIdParam, asyncHandler(getShipments));

// @route   PATCH /orders/:id/shipping-address { address, reason }
// @desc    Correct name/phone/street/city before dispatch (Admin only). PIN + state
//          are locked (they set the delivery charge). See services/orderAddressService.js.
// @access  Private/Admin
router.patch("/:id/shipping-address", protect, admin, validateIdParam, asyncHandler(updateOrderShippingAddress));

// @route   POST /orders/:id/shipments
// @desc    Create one parcel from a subset of the outstanding lines (Admin only)
// @access  Private/Admin
router.post("/:id/shipments", protect, admin, validateIdParam, asyncHandler(createShipment));

// @route   PATCH /orders/:id/shipments/:shipmentId/dispatch
// @desc    Hand an already-packed parcel to the courier (Admin only). Idempotent.
// @access  Private/Admin
// Without this a `packed` parcel is a dead end: its units are consumed from the
// remaining-to-ship pool, so they can never go in another box, and nothing moves it on.
router.patch(
  "/:id/shipments/:shipmentId/dispatch",
  protect,
  admin,
  validateShipmentParams,
  asyncHandler(dispatchShipment)
);

// @route   PATCH /orders/:id/shipments/:shipmentId/delivered
// @desc    Mark one parcel delivered (Admin only). Idempotent.
// @access  Private/Admin
router.patch(
  "/:id/shipments/:shipmentId/delivered",
  protect,
  admin,
  validateShipmentParams,
  asyncHandler(markShipmentDelivered)
);

// ── Partial cancellation ────────────────────────────────────────────────────
// Individual lines can die before delivery, each with its own refund. The order's
// `status` only becomes `cancelled` when the LAST live line goes (see
// services/cancellationService.js), so the whole-order side effects fire exactly once.
// Customers still cancel whole orders via PUT /:id/cancel — per-line is admin-only.

// @route   GET /orders/:id/cancellations
// @desc    Cancellations on an order + what may still be cancelled + the summary
// @access  Private (order owner or admin)
router.get("/:id/cancellations", protect, validateIdParam, asyncHandler(getCancellations));

// @route   POST /orders/:id/cancellations
// @desc    Cancel a subset of the live lines and price the refund (Admin only).
//          Does NOT send the refund — see the route below.
// @access  Private/Admin
router.post("/:id/cancellations", protect, admin, validateIdParam, validateLineCancellation, asyncHandler(createCancellation));

// @route   POST /orders/:id/cancellations/:cancellationId/refund
// @desc    Send that cancellation's refund to Razorpay (Admin only). Idempotent —
//          a double-click claims once and the second call is told it is already running.
// @access  Private/Admin
router.post(
  "/:id/cancellations/:cancellationId/refund",
  protect,
  admin,
  validateCancellationRefundBody,
  asyncHandler(refundCancellation)
);

// @route   POST /orders/:id/cancellations/:cancellationId/refund/revert
// @desc    Withdraw ONE cancellation's offline refund record (Admin only).
// @access  Private/Admin
router.post(
  "/:id/cancellations/:cancellationId/refund/revert",
  protect,
  admin,
  validateCancellationRefundRevert,
  asyncHandler(revertCancellationOfflineRefund)
);

// @route   PATCH /orders/:id/shipments/:shipmentId/lost
// @desc    Write off a parcel the courier lost (Admin only). Its units return to the
//          remaining-to-ship pool so a replacement can be sent.
// @access  Private/Admin
router.patch(
  "/:id/shipments/:shipmentId/lost",
  protect,
  admin,
  validateShipmentParams,
  asyncHandler(markShipmentLost)
);

// @route   POST /orders/bulk/status
// @desc    Bulk update order status (Admin only)
// @access  Private/Admin
router.post("/bulk/status", protect, admin, validateBulkStatusUpdate, asyncHandler(bulkUpdateStatus));

// @route   POST /orders/bulk/delete
// @desc    Bulk delete orders (Admin only, restricted to cancelled/failed)
// @access  Private/Admin
router.post("/bulk/delete", protect, admin, validateBulkDelete, asyncHandler(bulkDeleteOrders));

// @route   GET /orders/:id/status-history
// @desc    Get status history for an order
// @access  Private
router.get("/:id/status-history", protect, validateIdParam, asyncHandler(getStatusHistory));

// @route   GET /orders/:id/valid-transitions
// @desc    Get valid next statuses for an order
// @access  Private
router.get("/:id/valid-transitions", protect, validateIdParam, asyncHandler(getValidTransitions));

// @route   GET /orders/analytics/status-stats
// @desc    Get order status statistics (Admin only)
// @access  Private/Admin
router.get("/analytics/status-stats", protect, admin, validateOrderAnalyticsQuery, asyncHandler(getStatusStats));

// @route   GET /orders/analytics/fulfillment-metrics
// @desc    Get fulfillment performance metrics (Admin only)
// @access  Private/Admin
router.get("/analytics/fulfillment-metrics", protect, admin, validateOrderAnalyticsQuery, asyncHandler(getFulfillmentMetrics));

// ========================================
// TRACKING ENDPOINTS
// ========================================

// @route   POST /orders/:id/tracking
// @desc    Add tracking information to order (Admin only)
// @access  Private/Admin
router.post("/:id/tracking", protect, admin, validateTrackingInfo, asyncHandler(addTracking));

// @route   GET /orders/:id/tracking
// @desc    Get tracking history for an order
// @access  Private
router.get("/:id/tracking", protect, validateIdParam, asyncHandler(getTracking));

// @route   POST /orders/:id/tracking/events
// @desc    Add tracking event to order (Admin only)
// @access  Private/Admin
router.post("/:id/tracking/events", protect, admin, validateTrackingEvent, asyncHandler(addTrackingEvent));

// @route   GET /orders/track/:trackingNumber
// @desc    Public tracking lookup by tracking number
// @access  Public
router.get("/track/:trackingNumber", asyncHandler(trackByNumber));

// @route   GET /orders/tracking/carriers
// @desc    Get list of supported carriers
// @access  Public
router.get("/tracking/carriers", asyncHandler(getCarriers));

// @route   POST /orders/:id/tracking/simulate
// @desc    Simulate tracking events for testing (Admin only)
// @access  Private/Admin
router.post("/:id/tracking/simulate", protect, admin, asyncHandler(simulateTracking));

// @route   GET /orders/analytics/tracking-stats
// @desc    Get tracking statistics by carrier (Admin only)
// @access  Private/Admin
router.get("/analytics/tracking-stats", protect, admin, validateOrderAnalyticsQuery, asyncHandler(getTrackingStats));

// @route   GET /orders/admin/all
// @desc    Get all orders (Admin only)
// @access  Private/Admin
router.get("/admin/all", protect, adminOrMarketing, validateAdminOrderQuery, asyncHandler(getAllOrdersAdmin));

// ========================================
// RETURN REQUEST ENDPOINTS
// ========================================

// @route   POST /orders/:id/return
// @desc    Submit return request for delivered order
// @access  Private
router.post("/:id/return", protect, validateIdParam, validateOrderReturn, asyncHandler(submitReturnRequest));

// @route   GET /orders/:id/return
// @desc    Get return request details
// @access  Private
router.get("/:id/return", protect, validateIdParam, asyncHandler(getReturnRequest));

// @route   PUT /orders/:id/return/status
// @desc    Update return request status (Admin only)
// @access  Private/Admin
router.put("/:id/return/status", protect, admin, validateReturnStatusUpdate, asyncHandler(updateReturnStatus));

export default router;
