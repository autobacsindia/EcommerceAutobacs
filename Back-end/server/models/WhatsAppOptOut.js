import mongoose from 'mongoose';

/**
 * A phone number that asked for no more WhatsApp order updates.
 *
 * Keyed by the E.164 number itself (`_id`), so "is this number opted out" is a primary
 * key lookup and the collection needs no index of its own — nothing to build on the
 * live cluster (prod runs autoIndex off). A number, not an order or a user: a customer
 * who replies STOP means every order, including ones placed as a guest.
 *
 * Written by the provider webhooks (a STOP reply) and removed by a START reply.
 */
const whatsAppOptOutSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // +91XXXXXXXXXX
  optedOutAt: { type: Date, required: true },
  // Where it came from: the customer's own reply, and which provider carried it.
  source: { type: String, enum: ['reply', 'staff'], required: true },
  provider: { type: String, enum: ['waplify', 'meta'], default: undefined },
  keyword: { type: String, maxlength: 40 },
}, { timestamps: true, versionKey: false });

export default mongoose.models.WhatsAppOptOut || mongoose.model('WhatsAppOptOut', whatsAppOptOutSchema);
