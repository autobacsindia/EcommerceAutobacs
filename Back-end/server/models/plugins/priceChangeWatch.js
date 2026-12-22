import * as queues from '../../queue/queues.js';
import { PRICE_FIELDS, pricesChanged, snapshotPrices } from '../../utils/priceDropDetect.js';

/**
 * Tells the price-drop check when a product's price changed, on the two write paths
 * prices use: save() and findOneAndUpdate/findByIdAndUpdate. (updateOne, updateMany
 * and bulkWrite do not run these hooks; nothing in the app changes a price that way.)
 *
 * It queues on ANY change, up or down: the first change opens a 15-minute window and
 * carries the price from before it, so a mistake corrected inside the window compares
 * equal and nobody is told. Best effort: neither the extra read nor the queue may
 * ever fail the price write.
 */
const PRICE_KEYS = ['price', 'originalPrice', 'saleEndsAt', 'variants'];
const touchesPrice = (obj) => !!obj && Object.keys(obj).some((k) => PRICE_KEYS.includes(k.split('.')[0]));

const readPrior = async (find) => {
  try {
    return snapshotPrices(await find().select(PRICE_FIELDS).lean());
  } catch (err) {
    console.error('[PriceDrop] could not read the earlier price:', err.message);
    return null;
  }
};

const report = (productId, before, after) => {
  // Optional call: tests that stub the queue module may not define it.
  if (pricesChanged(before, after)) queues.enqueuePriceDropCheck?.(String(productId), before);
};

export default function priceChangeWatch(schema) {
  schema.pre('save', async function () {
    this._pricesBefore = null;
    if (this.isNew || !PRICE_KEYS.some((k) => this.isModified(k))) return;
    this._pricesBefore = await readPrior(() => this.constructor.findById(this._id));
  });
  schema.post('save', function (doc) {
    if (doc._pricesBefore) report(doc._id, doc._pricesBefore, snapshotPrices(doc));
  });

  schema.pre('findOneAndUpdate', async function () {
    this._pricesBefore = null;
    const update = this.getUpdate() || {};
    if (![update, update.$set, update.$unset].some(touchesPrice)) return;
    this._pricesBefore = await readPrior(() => this.model.findOne(this.getFilter()));
  });
  schema.post('findOneAndUpdate', async function (doc) {
    if (!this._pricesBefore || !doc) return;
    // `doc` may be the old version or a projection without prices: read the result.
    const after = await readPrior(() => this.model.findById(doc._id));
    report(doc._id, this._pricesBefore, after);
  });
}
