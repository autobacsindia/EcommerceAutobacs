/**
 * NotificationLog Model
 * One row per message to a customer (email or WhatsApp): was it sent, did it fail,
 * was it skipped on purpose — and why. Written by services/whatsapp/orderWhatsAppService.js
 * (WhatsApp) and services/customerMessageLog.js (email, from emailHandler.sendEmail).
 * Read by the staff order page and the "Messages sent to customers" page
 * (services/customerMessageService.js).
 *
 * Never holds a message body, a link or a code — a subject or template name only.
 */

import mongoose from 'mongoose';

const notificationLogSchema = new mongoose.Schema({
  // Unique identifier for the notification
  notificationId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  
  // Associated order ID. Not required: a welcome, password or back-in-stock email
  // belongs to a customer, not to an order.
  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    index: true
  },

  /*
    Who it was for, copied onto the row when it is written so the history page can
    search and show it without reading the order or the account (and still can after
    either is edited). `orderRef` is the reference the customer sees (AB-1A2B3C4D).
    All optional: rows written before 2026-12 have none (scripts/create-customer-message-indexes.js
    fills what it can).
  */
  orderRef: { type: String, default: undefined },
  customerName: { type: String, default: undefined, maxlength: 120 },
  customerEmail: { type: String, default: undefined, lowercase: true, trim: true, maxlength: 254 },
  customerPhone: { type: String, default: undefined, maxlength: 20 },
  
  // Recipient user ID. Not required: a WhatsApp message is logged against the ORDER,
  // and an order is not guaranteed a user (requiring it made the log throw for those).
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },
  
  // Notification channel
  type: {
    type: String,
    enum: ['email', 'sms', 'whatsapp'],
    required: true
  },
  
  // Event type that triggered the notification
  event: {
    type: String,
    enum: [
      'order_placed',
      'order_confirmed',
      'order_shipped',
      'order_delivered',
      'order_cancelled',
      'return_requested',
      'return_approved',
      'return_rejected',
      'item_received',
      'refund_processed',
      'tracking_update',
      // Return WhatsApp twins (services/whatsapp/returnWhatsApp.js); return_requested,
      // return_approved and return_rejected above are reused.
      'return_pickup_booked',
      'return_cancelled',
      'return_refunded',
      // WhatsApp order updates (services/whatsapp/orderWhatsAppService.js)
      'order_out_for_delivery',
      'order_delivery_failed',
      'order_delayed',
      'payment_failed',
      'refund_started',
      // A fresh payment link from the checkout-rescue queue (services/checkoutRescueService.js)
      'checkout_rescue',
      // "We missed your call" to a salesperson's customer (services/calls/callBackText.js)
      'missed_call_reply',
      // Progress milestones (services/orderProgressService.js)
      'order_preparing',
      'order_packed',
      'order_courier_booked',
      'order_still_on_it',
      'order_on_the_road', // email only
      'order_ships_from',
      'order_no_extra_payment',
      // After the order: extra payment receipt, GST invoice emailed
      'order_extra_payment_received',
      'gst_invoice_sent',
      // Email only (services/customerMessageLog.js)
      'return_received',
      'delivery_details_updated',
      'review_request',
      'spin_prize',
      'back_in_stock',
      'welcome',
      'account_verification',
      'password_reset',
      'password_changed',
      'order_claim_link',
      'support_reply',
      'other'
    ],
    required: true
  },
  
  // Recipient (email address or phone number)
  recipient: {
    type: String,
    required: true
  },
  
  // Delivery status. WhatsApp also uses `shadow` (WHATSAPP_MODE=shadow: would have
  // been sent, nothing was) and `skipped` (not sent on purpose — errorMessage says why).
  status: {
    type: String,
    enum: ['success', 'failed', 'retrying', 'shadow', 'skipped'],
    default: 'retrying',
    index: true
  },
  
  // Number of delivery attempts
  attemptCount: {
    type: Number,
    default: 1
  },
  
  // Service provider (SendGrid or Twilio)
  provider: {
    type: String,
    enum: ['sendgrid', 'twilio', 'mock', 'meta', 'waplify', 'zeptomail'],
    required: true
  },
  
  // Message ID from provider (for tracking). For WhatsApp, Meta's `wamid.…` — the key
  // the delivery-status webhook updates by.
  providerId: {
    type: String
  },

  /*
    WhatsApp only: what Meta's status webhook last told us. Only ever moves FORWARD
    (accepted → sent → delivered → read); `failed` can replace accepted/sent only.
    Statuses arrive out of order and more than once, so the update is conditional —
    see notificationLogRepository.advanceDeliveryStatus.
  */
  deliveryStatus: {
    type: String,
    enum: ['accepted', 'sent', 'delivered', 'read', 'failed'],
    default: undefined
  },
  deliveryStatusAt: { type: Date, default: undefined },
  
  // Error message if delivery failed
  errorMessage: {
    type: String
  },
  
  // Additional metadata
  metadata: {
    template: String,
    subject: String,
    messagePreview: String,
    retryDelays: [Number],
    httpStatusCode: Number,
    // WhatsApp: the mode it ran in, the once-only event key, and (shadow only) the
    // template variables that would have been sent.
    mode: String,
    key: String,
    params: [String]
  }
}, {
  timestamps: true // Adds createdAt and updatedAt
});

// Index for efficient queries
notificationLogSchema.index({ orderId: 1, type: 1 });
notificationLogSchema.index({ status: 1, createdAt: -1 });
// The WhatsApp status webhook looks a message up by Meta's id. Sparse, so rows that
// never carry an id cost nothing. NOT a `$type` partial index: the planner cannot
// infer `$type: 'string'` from `providerId: '<id>'`, so the webhook's query would
// never use it (proved in tests/whatsappWebhook.test.js). Built by
// scripts/create-whatsapp-indexes.js (prod runs autoIndex off).
notificationLogSchema.index({ providerId: 1 }, { name: 'notification_provider_id', sparse: true });

/*
  The "Messages sent to customers" page (services/customerMessageService.js). Built by
  scripts/create-customer-message-indexes.js — prod runs autoIndex off.
    notification_recent      the list itself: newest first, _id as the tie-breaker
    notification_recipient   "everything sent to this email / this WhatsApp number"
    notification_order_ref   "everything about order AB-1A2B3C4D"
    notification_cust_phone  an email row found by the customer's phone number
  The last two are sparse: rows without the field cost nothing.
*/
notificationLogSchema.index({ createdAt: -1, _id: -1 }, { name: 'notification_recent' });
notificationLogSchema.index({ recipient: 1, createdAt: -1 }, { name: 'notification_recipient' });
notificationLogSchema.index({ orderRef: 1, createdAt: -1 }, { name: 'notification_order_ref', sparse: true });
notificationLogSchema.index({ customerPhone: 1, createdAt: -1 }, { name: 'notification_cust_phone', sparse: true });

// TTL index for automatic cleanup after 90 days (7776000 seconds)
notificationLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7776000 });

// Instance method to mark as success
notificationLogSchema.methods.markSuccess = function(providerId) {
  this.status = 'success';
  this.providerId = providerId;
  this.errorMessage = undefined;
  return this.save();
};

// Instance method to mark as failed
notificationLogSchema.methods.markFailed = function(errorMessage) {
  this.status = 'failed';
  this.errorMessage = errorMessage;
  return this.save();
};

// Instance method to increment retry attempt
notificationLogSchema.methods.incrementAttempt = function(retryDelay) {
  this.attemptCount += 1;
  if (!this.metadata.retryDelays) {
    this.metadata.retryDelays = [];
  }
  this.metadata.retryDelays.push(retryDelay);
  return this.save();
};

// Static method to get notification stats for an order
notificationLogSchema.statics.getOrderStats = async function(orderId) {
  return this.aggregate([
    { $match: { orderId: mongoose.Types.ObjectId(orderId) } },
    {
      $group: {
        _id: '$type',
        total: { $sum: 1 },
        successful: {
          $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] }
        },
        failed: {
          $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] }
        }
      }
    }
  ]);
};

const NotificationLog = mongoose.model('NotificationLog', notificationLogSchema);

export default NotificationLog;
