/**
 * Refuse to save a NEW WordPress `/wp-content/` URL on a catalog/content model.
 *
 * The apex `autobacsindia.com` already serves the new storefront, which answers
 * 410 Gone for every `/wp-content/` path — so such a URL is a broken image the
 * moment it is saved. scripts/migrate-wp-content-images.js removes the ones
 * already stored; this keeps new ones from arriving (an admin pasting an old
 * link, a WooCommerce re-import, a script).
 *
 * "New" is the key word. A document that STILL carries a legacy URL from before
 * the migration must remain editable — refusing every save of it would lock an
 * admin out of fixing an unrelated price. So the rule is: the set of legacy
 * URLs after the write must be a subset of the set before it.
 *
 *   - `doc.save()`: only when the document holds a legacy URL, the stored copy
 *     is read to see whether it already did.
 *   - query updates (`updateOne`, `findOneAndUpdate`, `updateMany`, …): only
 *     when the update itself contains a legacy URL (rare), the matched
 *     documents are read to see whether they already held it.
 *
 * What counts as a legacy URL is utils/wpContentUrls.js — the same definition
 * the audit and the migration use.
 */
import { collectWpUrls } from '../../utils/wpContentUrls.js';

/** Max documents read to vet one query update. Beyond it, refuse. */
const MAX_VET = 1000;

export const LEGACY_URL_MESSAGE = 'Old WordPress image links (autobacsindia.com/wp-content/…) no longer load. Upload the image instead.';

export class LegacyWpUrlError extends Error {
  constructor(urls) {
    super(`${LEGACY_URL_MESSAGE} Rejected: ${[...urls].slice(0, 3).join(', ')}`);
    this.name = 'LegacyWpUrlError';
    this.statusCode = 400;
    this.urls = [...urls];
  }
}

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject({ depopulate: true }) : doc);

export default function noLegacyWpUrlsPlugin(schema) {
  /*
    No work at load time: the common save carries no legacy URL at all and
    returns after one walk. Only when it does is the stored copy read, to tell
    a URL the document already had (allowed) from one being added (refused).
  */
  schema.pre('save', async function refuseNewLegacyUrls() {
    const current = collectWpUrls(plain(this));
    if (!current.size) return;
    let before = new Set();
    if (!this.isNew) {
      const stored = await this.constructor.findById(this._id).lean();
      if (stored) before = collectWpUrls(stored);
    }
    const added = [...current].filter((u) => !before.has(u));
    if (added.length) throw new LegacyWpUrlError(added);
  });

  const vetQuery = async function vetQueryUpdate() {
    const update = this.getUpdate();
    if (!update) return;
    const proposed = collectWpUrls(update);
    if (!proposed.size) return;                       // the overwhelmingly common case: no read
    const existing = await this.model.find(this.getFilter()).limit(MAX_VET + 1).lean();
    if (existing.length > MAX_VET) throw new LegacyWpUrlError(proposed);
    const held = new Set();
    existing.forEach((d) => collectWpUrls(d, undefined, held));
    const added = [...proposed].filter((u) => !held.has(u));
    if (added.length) throw new LegacyWpUrlError(added);
  };
  for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace']) {
    schema.pre(op, vetQuery);
  }

  // Mongoose 9: insertMany pre hooks get the docs first and no `next` — throw to refuse.
  schema.pre('insertMany', function refuseOnInsertMany(docs) {
    const list = Array.isArray(docs) ? docs : [docs];
    const added = new Set();
    list.forEach((d) => collectWpUrls(plain(d), undefined, added));
    if (added.size) throw new LegacyWpUrlError(added);
  });
}
