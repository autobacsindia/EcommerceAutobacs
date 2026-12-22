/**
 * What a SUPPLIER may see — allow-lists, never `toObject()` / spread.
 *
 * Every supplier API response is built here, so a field added to a model later
 * (a selling price, a margin, another supplier, staff names) stays hidden until
 * someone adds it here on purpose. tests/supplierPortalFoundation.test.js fails if
 * a forbidden key ever appears.
 *
 * Deliberately absent: productId / slug (the supplier app never links to the
 * storefront price), supplierId, reviewer identity, bank account number, password
 * and code fields, anything from Product, SupplierPriceReview or MarginRule.
 */
import { byGodown } from '../services/supplierPortal/godownStock.js';
import { rolesOf } from './partnerRoles.js';

const id = (v) => (v == null ? null : String(v));
const date = (v) => (v ? new Date(v).toISOString() : null);

export function toSupplierAccountView(a) {
  if (!a) return null;
  return {
    id: id(a._id),
    email: a.email,
    emailVerified: Boolean(a.emailVerifiedAt),
    companyName: a.companyName,
    contactName: a.contactName,
    phone: a.phone,
    city: a.city || '',
    address: a.address || '',
    gstin: a.gstin || '',
    pan: a.pan || '',
    hasGstCertificate: Boolean(a.gstCertificate?.key),
    hasCancelledCheque: Boolean(a.cancelledCheque?.key),
    bank: {
      accountName: a.bank?.accountName || '',
      accountLast4: a.bank?.accountLast4 || '',
      ifsc: a.bank?.ifsc || '',
      upiId: a.bank?.upiId || '',
    },
    status: a.status,
    // Which parts of the app this account has (utils/partnerRoles.js).
    roles: rolesOf(a),
    reviewNote: a.reviewNote || '',
    submittedAt: date(a.submittedAt),
    mustChangePassword: a.mustChangePassword === true,
  };
}

/** `imageUrl(key)` turns a private key into a short-lived URL (supplier API decides how). */
export function toSupplierListingView(l, { imageUrl = () => null } = {}) {
  if (!l) return null;
  return {
    id: id(l._id),
    status: l.status,
    rev: l.rev || 0,
    title: l.title,
    brand: l.brand || '',
    partNumber: l.partNumber || '',
    description: l.description || '',
    fits: l.fits || '',
    categoryHint: l.categoryHint || '',
    specs: (l.specs || []).map((s) => ({ label: s.label, value: s.value })),
    images: (l.images || []).map((img) => ({ key: img.key, url: imageUrl(img.key) })),
    costPaise: l.costPaise,
    gstPct: l.gstPct,
    availability: l.availability,
    availabilityAt: date(l.availabilityAt),
    dispatchDays: l.dispatchDays ?? null,
    reviewNote: l.reviewNote || '',
    submittedAt: date(l.submittedAt),
    liveAt: date(l.liveAt),
    updatedAt: date(l.updatedAt),
    // Their own product record and stock (supplier-side only).
    sku: l.sku || '',
    barcode: l.barcode || '',
    hsnCode: l.hsnCode || '',
    mrpPaise: l.mrpPaise ?? null,
    warrantyMonths: l.warrantyMonths ?? null,
    warrantyNote: l.warrantyNote || '',
    weightGrams: l.weightGrams ?? null,
    dimensionsMm: { length: l.lengthMm ?? null, width: l.widthMm ?? null, height: l.heightMm ?? null },
    fitment: (l.fitment || []).map((f) => ({ make: f.make, model: f.model || '', yearFrom: f.yearFrom ?? null, yearTo: f.yearTo ?? null })),
    variants: (l.variants || []).map((v) => ({
      id: id(v._id), name: v.name, sku: v.sku || '', barcode: v.barcode || '', costPaise: v.costPaise ?? null, qty: v.qty || 0,
    })),
    stock: stockOf(l),
    // Where the stock is (main godown = 'main') and whether each unit has a serial.
    serialTracked: l.serialTracked === true,
    godownStock: byGodown(l),
  };
}

/**
 * { tracked, qty, lowAt, state }. With variants, qty is their total and the
 * warning is on that total. state: untracked | ok | low | out.
 */
export function stockOf(l) {
  const variants = l.variants || [];
  const qty = variants.length ? variants.reduce((n, v) => n + (v.qty || 0), 0) : (l.qty || 0);
  const lowAt = l.lowStockAt || 0;
  const tracked = l.trackStock === true;
  let state = 'untracked';
  if (tracked) state = qty <= 0 ? 'out' : lowAt > 0 && qty <= lowAt ? 'low' : 'ok';
  return { tracked, qty, lowAt, state };
}

export function toSupplierStockMoveView(m) {
  if (!m) return null;
  return {
    id: id(m._id),
    listingId: id(m.listing),
    variantId: m.variantId ? id(m.variantId) : null,
    title: m.title || '',
    variantName: m.variantName || '',
    reason: m.reason,
    delta: m.delta,
    qtyAfter: m.qtyAfter,
    note: m.note || '',
    godownId: m.godown ? id(m.godown) : 'main',
    toGodownId: m.reason === 'transfer' ? (m.toGodown ? id(m.toGodown) : 'main') : null,
    qty: m.qty ?? Math.abs(m.delta),
    serials: m.serials || [],
    // 'low' / 'out' when this very change crossed the reorder level (the same on a retry).
    alert: m.alert || null,
    takeId: m.take ? id(m.take) : null,
    at: date(m.createdAt),
  };
}

/** Keys that must NEVER appear anywhere in a supplier response (checked by tests). */
export const FORBIDDEN_SUPPLIER_KEYS = Object.freeze([
  'price', 'originalPrice', 'salePrice', 'sellingPrice', 'suggestedPrice', 'decidedPrice', 'priceAtRaise',
  'marginBp', 'targetBp', 'floorBp', 'margin', 'productId', 'product', 'slug', 'supplierId',
  'reviewedBy', 'reviewedByName', 'passwordHash', 'emailCode', 'accountNumber', 'failedLogins', 'lockedUntil',
  'sessionVersion', 'supplierAccount',
]);
