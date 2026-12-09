import ImportShipment from '../models/ImportShipment.js';
import PaymentRequest from '../models/PaymentRequest.js';
import Order from '../models/Order.js';

/**
 * Import shipments (models/ImportShipment.js). Data access only — who may do what
 * lives in services/importShipmentService.js. Reads the payment request and the
 * order, never writes either.
 */
const importShipmentRepository = {
  findById: (id) => ImportShipment.findById(id).lean(),
  findByRequest: (paymentRequest) => ImportShipment.findOne({ paymentRequest }).lean(),
  create: async (doc) => (await ImportShipment.create(doc)).toObject(),
  /** Compare-and-set on rev: null when someone else wrote it first. */
  updateAtRev: (id, rev, update) => ImportShipment.findOneAndUpdate({ _id: id, rev }, { ...update, $inc: { rev: 1 } }, { new: true }).lean(),
  /** A list page (no history: lists never carry it). */
  page: (query, { sort, limit }) => ImportShipment.find(query).sort(sort).limit(limit).select({ history: 0 }).lean(),
  findForOrder: (order, cap) => ImportShipment.find({ order }).limit(cap).lean(),
  stagesForOrder: (order, cap) => ImportShipment.find({ order }).select({ stage: 1 }).limit(cap).lean(),
  findForRequests: (ids) => ImportShipment.find({ paymentRequest: { $in: ids } }).select({ history: 0 }).lean(),
  /** What a tracker needs from its procurement record — no payee, no money. */
  findRequest: (id) => PaymentRequest.findById(id)
    .select({ number: 1, kind: 1, team: 1, status: 1, order: 1, orderNumber: 1, itemIds: 1, itemNames: 1 }).lean(),
  /** The orders' parcels (which items, shipped / delivered when) — the existing dispatch flow's record. */
  orderParcels: (ids) => Order.find({ _id: { $in: ids } })
    .select({ 'shipments.status': 1, 'shipments.lines': 1, 'shipments.shippedAt': 1, 'shipments.deliveredAt': 1 }).lean(),
};

export default importShipmentRepository;
