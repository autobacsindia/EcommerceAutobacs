/**
 * READ-ONLY audit: every database field that still holds a WordPress
 * `/wp-content/` URL.
 *
 * Why: the apex `autobacsindia.com` still serves WordPress. At cutover it moves
 * to the new storefront, and every `autobacsindia.com/wp-content/...` image
 * stored in Mongo dies with it. This counts what is left, per collection and per
 * field path, so the migration (scripts/migrate-wp-content-images.js) can be
 * sized, and so "zero left" can be proven afterwards.
 *
 * Writes nothing. Walks EVERY collection (not a hand-picked list — a
 * hand-picked list is how a collection gets forgotten), with the raw driver so
 * no model is imported and no index can be built.
 *
 * Usage (prod — from a folder with NO .env, so only Railway's vars apply):
 *   railway run node scripts/audit-wp-content-refs.js
 *   railway run node scripts/audit-wp-content-refs.js --urls-out /path/urls.txt
 *   railway run node scripts/audit-wp-content-refs.js --check-live 200
 *
 * --check-live N : HEAD-requests a sample of N distinct URLs, 4 at a time, to
 *                  report how many still load from WordPress today.
 */
import fs from 'fs';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';
import { findWpUrls, isOurWpUrl } from '../utils/wpContentUrls.js';

const argv = process.argv.slice(2);
const opt = (n, d = '') => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

/** Collapse array indexes so `images.3.url` and `images.7.url` count together. */
const shapeOf = (p) => p.replace(/\.\d+(?=\.|$)/g, '.[]');

/** Walk a document, calling visit(path, string) for every string leaf. */
export const walkStrings = (node, trail, visit) => {
  if (typeof node === 'string') { visit(trail, node); return; }
  if (node === null || typeof node !== 'object') return;
  if (node instanceof Date || Buffer.isBuffer(node) || node._bsontype) return;
  const entries = Array.isArray(node) ? node.map((v, i) => [i, v]) : Object.entries(node);
  for (const [k, v] of entries) walkStrings(v, trail ? `${trail}.${k}` : String(k), visit);
};

const uriHost = (u) => String(u || '').replace(/^mongodb(\+srv)?:\/\//, '').replace(/^.*@/, '').split(/[/?]/)[0] || '(unknown)';

const headCheck = async (url) => {
  try {
    const res = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15000) });
    return `${res.status}${res.ok ? '' : ''}`;
  } catch (e) {
    return `ERR ${e.name}`;
  }
};

const main = async () => {
  const { MONGODB_URI, MONGO_URI } = process.env;
  if (MONGODB_URI && MONGO_URI && uriHost(MONGODB_URI) !== uriHost(MONGO_URI)) {
    console.error('ABORT: MONGODB_URI and MONGO_URI point at different clusters.');
    process.exit(1);
  }
  const uri = MONGO_URI || MONGODB_URI;
  if (!uri) { console.error('ABORT: no MONGO_URI'); process.exit(1); }
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db;
  console.log(`READ-ONLY wp-content audit — cluster ${uriHost(uri)}, db ${db.databaseName}`);

  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();

  const perColl = {};
  const allUrls = new Map(); // url -> first "coll/id path"
  for (const name of names) {
    // Cheap pre-filter would need a text index; a full scan of each collection is
    // acceptable for a one-off read and is the only way not to miss a field.
    // Skip known telemetry/log collections only by size guard, not by name.
    const stats = { docs: 0, fields: 0, urls: 0, byPath: {}, examples: [] };
    for await (const doc of db.collection(name).find({}, { batchSize: 500 })) {
      let hit = false;
      walkStrings(doc, '', (p, s) => {
        if (!s.includes('wp-content')) return;
        const urls = findWpUrls(s, { all: true });
        if (!urls.length) return;
        hit = true;
        stats.fields += 1;
        stats.urls += urls.length;
        const ours = urls.filter((u) => isOurWpUrl(u));
        stats.ours = (stats.ours || 0) + ours.length;
        const shape = shapeOf(p);
        stats.byPath[shape] = (stats.byPath[shape] || 0) + urls.length;
        for (const u of ours) if (!allUrls.has(u)) allUrls.set(u, `${name}/${doc._id} ${p}`);
        if (stats.examples.length < 3) stats.examples.push(`${doc._id} ${p}: ${urls[0]}`);
      });
      if (hit) stats.docs += 1;
    }
    if (stats.docs) perColl[name] = stats;
  }

  console.log(`\ncollections scanned: ${names.length}`);
  for (const [name, s] of Object.entries(perColl).sort((a, b) => b[1].urls - a[1].urls)) {
    console.log(`\n## ${name}: ${s.docs} docs, ${s.fields} fields, ${s.urls} URL occurrences (${s.ours || 0} on our WP hosts)`);
    for (const [p, n] of Object.entries(s.byPath).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`   ${String(n).padStart(6)}  ${p}`);
    s.examples.forEach((e) => console.log(`   e.g. ${e}`));
  }
  const hosts = {};
  for (const u of allUrls.keys()) { const h = u.startsWith("/") && !u.startsWith("//") ? "(relative)" : new URL(u.startsWith("//") ? `https:${u}` : u).host; hosts[h] = (hosts[h] || 0) + 1; }
  console.log(`\nDISTINCT URLs: ${allUrls.size}`);
  console.log('by host:', JSON.stringify(hosts));

  const out = opt('urls-out', '');
  if (out) {
    fs.writeFileSync(out, [...allUrls.entries()].map(([u, w]) => `${u}\t${w}`).join('\n'));
    console.log(`url list written: ${out}`);
  }

  const n = Number(opt('check-live', 0));
  if (n > 0) {
    const all = [...allUrls.keys()];
    // Evenly spaced sample, not the first N (those cluster on one collection).
    const step = Math.max(1, Math.floor(all.length / n));
    const sample = all.filter((_, i) => i % step === 0).slice(0, n);
    const tally = {};
    const dead = [];
    for (let i = 0; i < sample.length; i += 4) {
      const rs = await Promise.all(sample.slice(i, i + 4).map(headCheck));
      rs.forEach((r, j) => { tally[r] = (tally[r] || 0) + 1; if (r !== '200') dead.push(`${r} ${sample[i + j]}`); });
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`\nLIVE CHECK (HEAD, ${sample.length} sampled):`, JSON.stringify(tally));
    dead.slice(0, 15).forEach((d) => console.log(`   ${d}`));
  }
  await mongoose.disconnect();
};

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error('fatal:', e); process.exit(1); });
}
