/**
 * Swap retired customer phone numbers for the round-robin line in
 * database-held CONTENT (page SEO, banners, offers, articles, product text…).
 *
 * WHY
 * ---
 * Code now shows +91 98954 13505 everywhere (web lib/contactInfo.ts, backend
 * config/company.js). But admins can type a number into CMS-style fields —
 * a banner, a product description, an SEO override — and those live in Mongo,
 * not in code. This finds them and swaps them, keeping each value's own format:
 *   "+91 98952 57905" -> "+91 98954 13505"
 *   "tel:+919895257905" -> "tel:+919895413505"
 *   "https://wa.me/919895257905" -> "https://wa.me/919895413505"
 *
 * SCOPE: only the content collections in CONTENT_COLLECTIONS. Customer, order,
 * staff, supplier and lead data are never scanned: a phone number there belongs
 * to that person and must not be rewritten.
 *
 * SAFETY
 *   - Dry run by default: prints every hit (collection, _id, field, before/after)
 *     and writes nothing.
 *   - --apply: one updateOne per document, filtered on the ORIGINAL value of each
 *     field, so a document an admin edited since the scan is skipped, not clobbered.
 *     Every original value is first saved to a rollback file.
 *   - --rollback <file>: puts the saved originals back (same guarded update).
 *   - Connects with { autoIndex: false } and imports no models, so it cannot
 *     build indexes against the cluster.
 *
 * Usage (prod — via Railway, no dotenv: the local .env is NOT prod):
 *   railway run node scripts/replace-support-phone.js                  # dry run
 *   railway run node scripts/replace-support-phone.js --apply          # write
 *   railway run node scripts/replace-support-phone.js --rollback <file>
 *
 * AFTER --apply: purge Redis route:* / public:* and Cloudflare so cached pages
 * stop serving the old number (not done by this script).
 */

import { writeFileSync, readFileSync } from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

/** Numbers customers must no longer see (10-digit core, no country code). */
export const RETIRED = ['9895257905', '9895502139'];
/** The round-robin customer line (10-digit core). Matches config/company.js. */
export const CURRENT = '9895413505';

/** Content collections an admin can type a phone number into. Missing ones are skipped. */
export const CONTENT_COLLECTIONS = [
  'pageseos', 'promobanners', 'festivaloffers', 'festivalthemes', 'articles',
  'products', 'categories', 'brands', 'jobpostings', 'careercategories',
  'sliptemplates', 'campaigns', 'spincampaigns', 'presscoverages', 'reels',
  'sprocketfacts', 'loyaltyconfigs',
];

// A retired number's 10 digits with optional spaces/dashes between them, not
// glued to other digits (so it can't match inside a longer number) — except an
// optional 91 country code in front (+91…, wa.me/91…), which is left as is.
const looseSource = (digits) => `(?<=(?:^|\\D)(?:91[ \\-]?)?)${digits.split('').join('[ \\-]?')}(?!\\d)`;
const RETIRED_RE = new RegExp(RETIRED.map(looseSource).join('|'), 'g');

/**
 * Replace every retired number in `text` with CURRENT, digit by digit, so the
 * value keeps its own spacing, dashes and prefix (+91, tel:, wa.me/…).
 * @param {string} text
 * @returns {string}
 */
export function replaceRetired(text) {
  return text.replace(RETIRED_RE, (match) => {
    let i = 0;
    return match.replace(/\d/g, () => CURRENT[i++]);
  });
}

/**
 * Every string inside `doc` that holds a retired number, with its dotted path.
 * Walks nested objects and arrays; skips _id and non-plain values (Dates, ObjectIds).
 * @param {unknown} doc
 * @returns {{ path: string, before: string, after: string }[]}
 */
export function findHits(doc, prefix = '') {
  if (typeof doc === 'string') {
    const after = replaceRetired(doc);
    return after === doc ? [] : [{ path: prefix, before: doc, after }];
  }
  if (Array.isArray(doc)) return doc.flatMap((v, i) => findHits(v, prefix ? `${prefix}.${i}` : String(i)));
  if (doc && typeof doc === 'object' && Object.getPrototypeOf(doc) === Object.prototype) {
    return Object.entries(doc).flatMap(([k, v]) => (k === '_id' && !prefix ? [] : findHits(v, prefix ? `${prefix}.${k}` : k)));
  }
  return [];
}

const snippet = (s, max = 90) => {
  const i = Math.max(0, s.search(new RegExp(RETIRED.map(looseSource).join('|'))));
  const start = Math.max(0, i - 30);
  const out = s.slice(start, start + max).replace(/\s+/g, ' ');
  return `${start > 0 ? '…' : ''}${out}${start + max < s.length ? '…' : ''}`;
};

/** Guarded write: only if every field still holds the value we read. */
async function guardedSet(coll, _id, changes, from, to) {
  const filter = { _id };
  const set = {};
  for (const c of changes) {
    filter[c.path] = c[from];
    set[c.path] = c[to];
  }
  const r = await coll.updateOne(filter, { $set: set });
  return r.modifiedCount === 1;
}

async function main() {
  const args = process.argv.slice(2);
  const APPLY = args.includes('--apply');
  const rbIdx = args.indexOf('--rollback');
  const ROLLBACK_FILE = rbIdx >= 0 ? args[rbIdx + 1] : null;
  if (rbIdx >= 0 && !ROLLBACK_FILE) throw new Error('--rollback needs the file path the --apply run printed');

  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGO_URI is not set (run it with `railway run` for prod)');

  const { default: mongoose } = await import('mongoose');
  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  console.log(`Connected to database "${db.databaseName}".`);

  try {
    if (ROLLBACK_FILE) {
      const saved = JSON.parse(readFileSync(ROLLBACK_FILE, 'utf8'));
      const { ObjectId } = mongoose.Types;
      let ok = 0; let skipped = 0;
      for (const d of saved.documents) {
        const id = d.idType === 'ObjectId' ? new ObjectId(d._id) : d._id;
        // Rollback: field must still hold what we wrote ("after"); put "before" back.
        if (await guardedSet(db.collection(d.collection), id, d.changes, 'after', 'before')) ok += 1;
        else { skipped += 1; console.warn(`  skipped ${d.collection} ${d._id}: changed since --apply`); }
      }
      console.log(`Rollback done: ${ok} document(s) restored, ${skipped} skipped.`);
      return;
    }

    const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
    const found = [];
    for (const name of CONTENT_COLLECTIONS) {
      if (!existing.has(name)) { console.log(`  ${name}: not in this database, skipped`); continue; }
      let scanned = 0; let hits = 0;
      for await (const doc of db.collection(name).find({}, { batchSize: 500 })) {
        scanned += 1;
        const changes = findHits(doc);
        if (!changes.length) continue;
        hits += 1;
        found.push({ collection: name, _id: doc._id, changes });
      }
      console.log(`  ${name}: ${scanned} scanned, ${hits} with an old number`);
    }

    console.log(`\n${found.length} document(s) to change:`);
    for (const f of found) {
      for (const c of f.changes) {
        console.log(`  ${f.collection} ${f._id} ${c.path}\n     before: ${snippet(c.before)}\n     after:  ${snippet(c.after)}`);
      }
    }

    if (!APPLY) {
      console.log('\nDRY RUN — nothing written. Re-run with --apply to make these changes.');
      return;
    }
    if (!found.length) { console.log('\nNothing to apply.'); return; }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rollbackPath = path.resolve(`replace-support-phone-rollback-${stamp}.json`);
    writeFileSync(rollbackPath, JSON.stringify({
      createdAt: new Date().toISOString(),
      database: db.databaseName,
      documents: found.map((f) => ({
        collection: f.collection,
        _id: String(f._id),
        idType: f._id?._bsontype === 'ObjectId' || f._id?.constructor?.name === 'ObjectId' ? 'ObjectId' : typeof f._id,
        changes: f.changes,
      })),
    }, null, 2));
    console.log(`\nRollback file written FIRST: ${rollbackPath}`);

    let ok = 0; let skipped = 0;
    for (const f of found) {
      if (await guardedSet(db.collection(f.collection), f._id, f.changes, 'before', 'after')) ok += 1;
      else { skipped += 1; console.warn(`  skipped ${f.collection} ${f._id}: edited since the scan — re-run to pick it up`); }
    }
    console.log(`\nApplied: ${ok} document(s) updated, ${skipped} skipped.`);
    console.log(`ROLLBACK: railway run node scripts/replace-support-phone.js --rollback ${rollbackPath}`);
    console.log('NEXT: purge Redis route:* / public:* and Cloudflare so cached pages drop the old number.');
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`FAILED: ${err.message}`);
    process.exitCode = 1;
  });
}
