import mongoose from 'mongoose';

/**
 * An overseas purchase on its way to us: the import tracker procurement keeps for a
 * procurement record (a supplier payment request, PR-xxxx). Its existence IS the
 * record's "import" flag — one tracker per request (unique below).
 *
 * Stages (services/importShipmentService.js owns the rules):
 *
 *   purchased → export_clearance → departed (air / sea) → in_transit
 *     → arrived_india → customs ─┬─▶ in_storage → dispatched → delivered   (our storage)
 *                                └─▶ dispatched → delivered                 (straight to the customer)
 *
 * Forward only. Going back is a correction (admin or procurement head, with a
 * reason), kept in `history` like every other move.
 *
 * NOT an order status and not money: the customer order's state machine, its
 * payment and the payment request are never written here. When the request is for
 * an order's items, "dispatched" / "delivered" are read from the order's own parcels
 * (the existing dispatch / courier flow), never set by hand.
 */

const FileSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true },
    provider: { type: String, default: '' },
    name: { type: String, default: '', maxlength: 200 },
    contentType: { type: String, default: '' },
    bytes: { type: Number, default: 0 },
  },
  { _id: true }
);

const HistorySchema = new mongoose.Schema(
  {
    stage: { type: String, required: true },
    from: { type: String, default: '' },
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String, default: '' }, // '' + source 'order' = read from the order's parcels
    role: { type: String, default: '' },
    note: { type: String, default: '', maxlength: 1000 },
    // 'manual' (procurement moved it), 'correction' (moved back / sideways, with a reason),
    // 'order' (the order's own dispatch / courier flow), 'details' (mode / tracking edited).
    source: { type: String, enum: ['manual', 'correction', 'order', 'details', 'start'], default: 'manual' },
    file: { type: FileSchema, default: null },
  },
  { _id: true }
);

const ImportShipmentSchema = new mongoose.Schema(
  {
    paymentRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentRequest', required: true },
    // Snapshots, so the tracker reads right on its own (lists never join the request).
    number: { type: String, required: true }, // PR-0191
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    orderNumber: { type: String, default: '' },
    itemIds: [{ type: mongoose.Schema.Types.ObjectId }],
    itemNames: [{ type: String }],

    mode: { type: String, enum: ['air', 'sea', ''], default: '' },
    trackingNumber: { type: String, default: '', maxlength: 80 }, // AWB (air) / BL (sea) / tracking
    carrier: { type: String, default: '', maxlength: 80 },

    stage: { type: String, required: true },
    stageAt: { type: Date, required: true },
    // Decided at the step after customs: 'storage' (our warehouse) or 'customer'.
    destination: { type: String, enum: ['storage', 'customer', ''], default: '' },

    history: { type: [HistorySchema], default: [] },
    // Bumped on every write: moves are compare-and-set on it, so two clicks land once.
    rev: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

// One tracker per procurement record (the "import" flag); a double click makes one.
ImportShipmentSchema.index({ paymentRequest: 1 }, { unique: true, name: 'import_shipment_request' });
// The tracker list, newest first (keyset on createdAt, _id) — all, or one stage.
ImportShipmentSchema.index({ createdAt: -1, _id: -1 }, { name: 'import_shipment_newest' });
ImportShipmentSchema.index({ stage: 1, createdAt: -1, _id: -1 }, { name: 'import_shipment_stage' });
// An order's trackers (staff order page, customer's "on its way from abroad" line).
ImportShipmentSchema.index(
  { order: 1 },
  { name: 'import_shipment_order', partialFilterExpression: { order: { $type: 'objectId' } } }
);

export default mongoose.models.ImportShipment || mongoose.model('ImportShipment', ImportShipmentSchema);
