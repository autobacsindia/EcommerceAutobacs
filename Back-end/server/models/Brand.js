import mongoose from "mongoose";
import SeoSchema from "./shared/seoSchema.js";
import slugHistoryPlugin from './plugins/slugHistory.js';
import noLegacyWpUrlsPlugin from './plugins/noLegacyWpUrls.js';

const BrandSchema = new mongoose.Schema({
  name: { 
    type: String, 
    required: true,
    trim: true 
  },
  slug: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  externalId: {
    type: String,
    sparse: true,
    index: true
  },
  logo: {
    url:       { type: String, default: '' },  // Cloudinary secure_url
    public_id: { type: String, default: '' },  // Cloudinary public_id (for deletion)
  },
  description: {
    type: String
  },
  isActive: {
    type: Boolean,
    default: true
  },
  // Facet of the brand: a car make (Toyota), a parts manufacturer (Brembo),
  // or the in-house store brand. Lets the UI split "Shop by Make" vs "Shop by Brand".
  type: {
    type: String,
    enum: ['make', 'manufacturer', 'house'],
    default: 'manufacturer',
    index: true
  },
  // Title-matching aliases used to resolve a brand for products WordPress left
  // untagged (e.g. ['benz','amg','g-class'] → Mercedes-Benz).
  aliases: {
    type: [String],
    default: []
  },

  // SEO metadata overrides (optional; blank fields fall back to name/description
  // on the frontend). See models/shared/seoSchema.js.
  seo: { type: SeoSchema, default: () => ({}) }
}, {
  timestamps: true
});

// Indexes for better query performance
BrandSchema.index({ name: 1 });
// BrandSchema.index({ externalId: 1 }); // Defined in schema

// Transform the output to always use ObjectId as id
BrandSchema.set('toJSON', {
  transform: function (doc, ret) {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
  }
});

// Old slugs are kept so a renamed URL 301s instead of 404ing — see the plugin.
BrandSchema.plugin(slugHistoryPlugin);

BrandSchema.plugin(noLegacyWpUrlsPlugin);

export default mongoose.model("Brand", BrandSchema);