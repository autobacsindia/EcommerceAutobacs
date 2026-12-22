/**
 * Build the indexes for QR coupons (prod runs autoIndex off, so a deploy never builds
 * one). Read from the schemas, so this cannot drift from them:
 *
 *   qrcampaigns      qrcampaign_slug_unique        one link name, one campaign
 *   qrregistrations  qrreg_email_unique            one coupon per email, ever, across campaigns
 *                    qrreg_phone_unique            the phone rule (config/qrCoupon.js QR_PHONE_RULE)
 *                    qrreg_coupon_unique           coupon → its registration
 *                    qrreg_campaign_recent         the staff list, newest first
 *   qrscandays       qrscan_day_unique             one counter row per day and source
 *
 * It also CHECKS that `coupons` has its unique { code } index (two people must never
 * hold one code) and never builds that one: `coupons` holds data.
 *
 * Run after the deploy and before the first campaign goes live (going live is refused
 * until these exist). The collections are new and empty, so it is instant. Safe to rerun.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-qr-coupon-indexes.js           # dry run
 *   node scripts/create-qr-coupon-indexes.js --apply   # build
 *
 * Rollback: stop every QR campaign first, then dropIndex('<name>') on each collection.
 */
import mongoose from 'mongoose';
import QrCampaign from '../models/QrCampaign.js';
import QrRegistration from '../models/QrRegistration.js';
import QrScanDay from '../models/QrScanDay.js';
import qrCouponRepository from '../repositories/qrCouponRepository.js';

const APPLY = process.argv.includes('--apply');

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  for (const model of [QrCampaign, QrRegistration, QrScanDay]) {
    const coll = model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    for (const [keys, options] of model.schema.indexes()) {
      let state = 'would build';
      if (existing.has(options.name)) state = 'already there';
      else if (apply) { await coll.createIndex(keys, options); state = 'built'; }
      log(`[qr-coupon-indexes] ${coll.collectionName}.${options.name}: ${state}`);
    }
  }
  const missing = await qrCouponRepository.missingIndexes();
  log(missing.length ? `[qr-coupon-indexes] STILL MISSING: ${missing.join('; ')}` : '[qr-coupon-indexes] ready to go live');
  return missing;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(APPLY ? '[qr-coupon-indexes] APPLY' : '[qr-coupon-indexes] dry run (add --apply to build)');
  const missing = await buildIndexes();
  await mongoose.disconnect();
  if (APPLY && missing.length) process.exit(1);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[qr-coupon-indexes] failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
