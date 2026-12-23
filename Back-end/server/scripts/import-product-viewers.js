/**
 * Put real "people who viewed this product in the last 28 days" figures on product pages.
 *
 * Input: a JSON file read from Google Analytics → Pages and screens, last 28 days,
 *   { "throughDay": "2026-12-22", "rows": [["/products/<slug>", <active users>], …] }
 *
 * Replaces ONE document (models/ProductViewers.js); nothing else is touched. Paths that
 * are not a product on sale are skipped. Two paths of one product: the larger figure is
 * kept, never the sum (the same person may be in both).
 *
 * Usage (production, from Back-end/server):
 *   railway run node scripts/import-product-viewers.js <file.json>           # dry run
 *   railway run node scripts/import-product-viewers.js <file.json> --apply
 *
 * ROLLBACK: --apply first prints the previous period; import that file again, or delete
 * the one document in `productviewers`: product pages then show only the live count.
 */
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import ProductViewers, { PRODUCT_VIEWERS_ID } from '../models/ProductViewers.js';
import { isCurrentFigure, minimumsToShow } from '../config/livePresence.js';

/** @returns {Map<string, number>} slug → people. Throws on anything that is not a clean export. */
export function readRows({ throughDay, rows }, now = Date.now()) {
  if (!isCurrentFigure(throughDay, now)) throw new Error(`throughDay "${throughDay}" is not a recent day`);
  if (!Array.isArray(rows) || !rows.length) throw new Error('No rows');
  const bySlug = new Map();
  for (const [path, people] of rows) {
    if (!Number.isInteger(people) || people < 0) throw new Error(`Not a whole number of people: ${path} = ${people}`);
    const slug = /^\/products\/([^/?#]+)\/?$/.exec(path)?.[1]?.toLowerCase();
    if (slug) bySlug.set(slug, Math.max(people, bySlug.get(slug) ?? 0));
  }
  return bySlug;
}

/** @returns the summary; writes only with `apply`. */
export async function importProductViewers(input, { apply = false, now = Date.now() } = {}) {
  const bySlug = readRows(input, now);
  const products = await Product.find({ slug: { $in: [...bySlug.keys()] }, isActive: true, deletedAt: null })
    .select('slug').lean();
  if (!products.length) throw new Error('No row matches a product on sale: wrong file or wrong database');
  const people = Object.fromEntries(products.map((p) => [String(p._id), bySlug.get(p.slug)]));
  const previous = await ProductViewers.findById(PRODUCT_VIEWERS_ID).lean();
  if (previous && previous.throughDay > input.throughDay) throw new Error(`Newer figures are already in (${previous.throughDay})`);
  if (apply) {
    await ProductViewers.replaceOne({ _id: PRODUCT_VIEWERS_ID }, { throughDay: input.throughDay, people }, { upsert: true, runValidators: true });
  }
  return {
    throughDay: input.throughDay,
    previous: previous ? { throughDay: previous.throughDay, products: Object.keys(previous.people ?? {}).length } : null,
    rows: bySlug.size,
    matched: products.length,
    shown: Object.values(people).filter((n) => n >= minimumsToShow().viewers).length,
    applied: apply,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const uri = process.env.MONGO_URI;
  try {
    if (!file || !uri) throw new Error('Usage: railway run node scripts/import-product-viewers.js <file.json> [--apply]');
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
    console.log('Database:', mongoose.connection.name);
    console.log(await importProductViewers(JSON.parse(readFileSync(file, 'utf8')), { apply: process.argv.includes('--apply') }));
    if (!process.argv.includes('--apply')) console.log('Dry run: nothing written. Add --apply to write.');
  } catch (err) {
    console.error('Not imported:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
