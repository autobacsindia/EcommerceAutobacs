import mongoose from 'mongoose';
import SeoSchema from './shared/seoSchema.js';

/**
 * A fitting partner shown on the public Installer Finder (/installers) and in the
 * customer app. Admin-managed (staff panel → Installers); no customer writes.
 *
 * Location is a plain lat/lng pair, not GeoJSON: the finder loads every active
 * installer (a bounded list of a few hundred at most) and does "near me" on the
 * device, so no $near query — and no 2dsphere index — is needed. If the list
 * ever grows past what one bounded read can carry, that is the moment to add a
 * geo index and a server-side near query, as its own change.
 *
 * cityKey / stateKey are lower-cased copies kept by the pre-validate hook so the
 * public filter is an exact, index-backed match instead of a case-insensitive
 * regex.
 */

export const WEEK_DAYS = Object.freeze(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const OpeningHoursSchema = new mongoose.Schema(
  {
    day: { type: String, enum: WEEK_DAYS, required: true },
    opens: { type: String, match: HHMM, required: true },
    closes: { type: String, match: HHMM, required: true },
  },
  { _id: false },
);

const PhotoSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 1000 },
    alt: { type: String, trim: true, maxlength: 160, default: '' },
  },
  { _id: false },
);

const InstallerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 140 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },

    // Optional since 2026-12-18: staff paste one Google link/address and these fill
    // themselves when the lookup finds them. The pin (lat/lng) is what is required.
    address: { type: String, trim: true, maxlength: 300, default: '' },
    city: { type: String, trim: true, maxlength: 80, default: '' },
    state: { type: String, trim: true, maxlength: 80, default: '' },
    pincode: { type: String, trim: true, default: '', validate: { validator: (v) => !v || /^[1-9]\d{5}$/.test(v), message: 'Pincode must be 6 digits' } },
    cityKey: { type: String, lowercase: true, trim: true },
    stateKey: { type: String, lowercase: true, trim: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    googleMapsUrl: { type: String, trim: true, maxlength: 1000, default: '' },

    phone: { type: String, trim: true, maxlength: 20, default: '' },
    whatsapp: { type: String, trim: true, maxlength: 20, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },

    services: { type: [String], default: [] },
    brands: { type: [String], default: [] },
    photos: { type: [PhotoSchema], default: [] },
    openingHours: { type: [OpeningHoursSchema], default: [] },
    hoursNote: { type: String, trim: true, maxlength: 200, default: '' },

    isActive: { type: Boolean, default: true },
    /** Dev-only sample rows (scripts/seed-demo-installers.js). Never public in prod listings. */
    isDemo: { type: Boolean, default: false },

    seo: { type: SeoSchema, default: () => ({}) },
  },
  { timestamps: true },
);

// Mongoose 9: sync hooks take no `next`.
InstallerSchema.pre('validate', function setKeys() {
  this.cityKey = String(this.city || '').trim().toLowerCase();
  this.stateKey = String(this.state || '').trim().toLowerCase();
});

// One page per slug.
InstallerSchema.index({ slug: 1 }, { unique: true, name: 'slug_1' });
// Public list A→Z (cursor on name, _id).
InstallerSchema.index({ isActive: 1, name: 1, _id: 1 }, { name: 'isActive_1_name_1__id_1' });
// Public list narrowed to a state / city, still A→Z.
InstallerSchema.index({ isActive: 1, stateKey: 1, cityKey: 1, name: 1, _id: 1 }, { name: 'isActive_1_stateKey_1_cityKey_1_name_1__id_1' });
// Public list narrowed to a pincode.
InstallerSchema.index({ isActive: 1, pincode: 1 }, { name: 'isActive_1_pincode_1' });

export default mongoose.models.Installer || mongoose.model('Installer', InstallerSchema);
