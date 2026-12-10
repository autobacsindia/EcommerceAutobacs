/**
 * Fill in model years for product → vehicle fits (Product.vehicleFitYears).
 *
 * A product's `compatibleVehicles` says WHICH vehicles it fits but never which
 * years. Most of the time the year is already written in the product title
 * ("Suzuki Swift (2018–2023) Carbon Fiber Hood"). This script reads it from
 * there and, for everything it cannot read with confidence, writes a CSV for
 * staff instead of guessing. Decisions: utils/vehicleFitYears.js (pure, tested).
 *
 * ── What gets written ────────────────────────────────────────────────────────
 *   fill      years in the TITLE or a "Compatibility" spec row, next to that
 *             vehicle's name (or the product fits only one vehicle). Written.
 *   approved  a row staff marked approve=yes in the CSV (--approved). Written,
 *             with the years staff typed.
 *   suggest   years only in the description, or a lone year ("Thar 2020").
 *             NOT written — staff tick it in the CSV.
 *   staff     nothing usable. NOT written — staff fill it in.
 *   keep      the fit already has years. NEVER overwritten, so re-runs and
 *             staff edits in the admin panel are always safe.
 *
 * ── Safety ───────────────────────────────────────────────────────────────────
 *   • DRY-RUN by default. --apply is required to write.
 *   • Only `vehicleFitYears` is ever written. No other field, no deletes.
 *   • Each write is conditional on the product's years being exactly what this
 *     run read, so a staff edit made mid-run wins and is reported as skipped.
 *   • Before the first write, a journal of every product's previous value is
 *     saved. --rollback=<journal.json> restores exactly that run.
 *   • Connects with { autoIndex: false, autoCreate: false } — builds nothing.
 *   • No dotenv: run it under `railway run` so it reads Railway's MONGO_URI.
 *     The local .env points at the TEST cluster; the target host is printed
 *     first so you can stop before anything happens.
 *
 * ── Usage (from Back-end/server, in a folder without a .env) ────────────────
 *   # 1. dry run: totals, examples, and the staff CSV. Writes nothing.
 *   railway run -s EcommerceAutobacs node scripts/backfill-vehicle-fit-years.js --report=fit-years.csv
 *
 *   # 2. write the high-confidence rows (+ any staff-approved CSV rows)
 *   railway run -s EcommerceAutobacs node scripts/backfill-vehicle-fit-years.js --apply \
 *       [--approved=fit-years-approved.csv]
 *
 *   # undo a run
 *   railway run -s EcommerceAutobacs node scripts/backfill-vehicle-fit-years.js \
 *       --rollback=backfill-vehicle-fit-years.<ts>.json
 *
 * Staff CSV: open the report, put `yes` in the `approve` column for each row
 * whose years are right (edit year_from / year_to first if needed; leave
 * year_to empty for "onwards"), save, and pass it with --approved.
 *
 * ── After --apply or --rollback: caches ─────────────────────────────────────
 * The script asks the storefront to refresh every changed product page (Next.js
 * tags) and clears the Redis route:* / public:* caches when REDIS_URL is
 * reachable. Redis-Cache has no public URL, so from a laptop that step prints
 * "not reachable" — then clear it from the admin panel (Redis → Clear cache) or
 * `railway ssh -- npm run flush-cache`.
 */

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { parse as parseCsv } from 'csv-parse/sync';
import Product from '../models/Product.js';
import Vehicle from '../models/Vehicle.js';
import {
  planProductFitYears,
  fitKey,
  formatFitYears,
  MIN_FIT_YEAR,
  maxFitYear,
} from '../utils/vehicleFitYears.js';
import { revalidateFrontendTags } from '../services/frontendRevalidator.js';
import { productBulkTags } from '../utils/nextTags.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const APPLY = flag('apply');
const REPORT = opt('report');
const APPROVED = opt('approved');
const ROLLBACK = opt('rollback');
const SITE = (process.env.FRONTEND_URL || 'https://autobacsindia.com').split(',')[0].trim().replace(/\/+$/, '');

const CSV_COLUMNS = [
  'approve', 'year_from', 'year_to', 'action', 'confidence', 'product', 'vehicle',
  'evidence', 'url', 'product_id', 'vehicle_id',
];

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function targetDescription(uri) {
  try {
    const u = new URL(uri.replace(/^mongodb(\+srv)?:/, 'http:'));
    return `${u.host}${u.pathname || ''}`;
  } catch {
    return '(unparseable URI)';
  }
}

/** Staff CSV → Map(fitKey → {yearFrom, yearTo}) for rows with approve=yes. */
function readApproved(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'), { columns: true, skip_empty_lines: true, trim: true });
  const out = new Map();
  const max = maxFitYear();
  const bad = [];
  rows.forEach((r, i) => {
    if (!/^(y|yes)$/i.test(r.approve || '')) return;
    const yearFrom = Number(r.year_from);
    const yearTo = r.year_to === '' || r.year_to == null ? null : Number(r.year_to);
    const okYear = (y) => Number.isInteger(y) && y >= MIN_FIT_YEAR && y <= max;
    if (!r.product_id || !r.vehicle_id || !okYear(yearFrom) || (yearTo !== null && (!okYear(yearTo) || yearTo < yearFrom))) {
      bad.push(`line ${i + 2}: ${r.product || r.product_id} / ${r.vehicle} (${r.year_from}–${r.year_to})`);
      return;
    }
    out.set(fitKey(r.product_id, r.vehicle_id), { yearFrom, yearTo });
  });
  if (bad.length) {
    console.error(`\n[ABORT] ${bad.length} approved row(s) have unusable years — fix them and re-run:`);
    bad.slice(0, 30).forEach((b) => console.error(`  ${b}`));
    process.exit(1);
  }
  return out;
}

async function purgeCaches(slugs) {
  await revalidateFrontendTags(productBulkTags(slugs.map((slug) => ({ slug }))));
  console.log(`Storefront: asked to refresh ${slugs.length} product page(s)${process.env.REVALIDATE_SECRET ? '' : ' — SKIPPED, REVALIDATE_SECRET not set'}.`);

  if (!process.env.REDIS_URL) {
    console.log('Redis: REDIS_URL not set — clear the cache from the admin panel (Redis → Clear cache).');
    return;
  }
  const { default: Redis } = await import('ioredis');
  const { flushResponseCaches } = await import('../services/cache/flush.js');
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000, lazyConnect: true });
  redis.on('error', () => {});
  try {
    await redis.connect();
    const { total } = await flushResponseCaches(redis);
    console.log(`Redis: cleared ${total} cached response(s).`);
  } catch (err) {
    console.log(`Redis: not reachable from here (${err.message}).`);
    console.log('  → clear it from the admin panel (Redis → Clear cache) or: railway ssh -- npm run flush-cache');
  } finally {
    redis.disconnect();
  }
}

async function rollback(file) {
  const journal = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Rolling back ${journal.entries.length} product(s) from ${file} (run of ${journal.startedAt})`);
  let restored = 0;
  const conflicts = [];
  const slugs = [];
  for (const e of journal.entries) {
    // Only undo what THIS run wrote: if staff changed the years since, keep theirs.
    const res = await Product.updateOne(
      { _id: e.productId, vehicleFitYears: e.after },
      e.before === null ? { $unset: { vehicleFitYears: 1 } } : { $set: { vehicleFitYears: e.before } },
    );
    if (res.modifiedCount === 1) { restored += 1; slugs.push(e.slug); } else conflicts.push(e.name);
  }
  console.log(`Restored ${restored}. Left alone (changed since, or already restored): ${conflicts.length}`);
  conflicts.slice(0, 20).forEach((n) => console.log(`  - ${n}`));
  if (slugs.length) await purgeCaches(slugs);
}

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error('[ERROR] MONGO_URI not set. Run under `railway run`.');
    process.exit(1);
  }
  console.log(`Target: ${targetDescription(uri)}`);
  console.log(`Mode:   ${ROLLBACK ? 'ROLLBACK' : APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}\n`);

  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });

  if (ROLLBACK) {
    await rollback(ROLLBACK);
    return;
  }

  const approved = APPROVED ? readApproved(APPROVED) : new Map();
  if (APPROVED) console.log(`Staff-approved rows read: ${approved.size}`);

  const vehicles = await Vehicle.find({}).select('make model').lean();
  const vehiclesById = new Map(vehicles.map((v) => [String(v._id), v]));

  const products = await Product.find({ isActive: true })
    .select('name slug compatibleVehicles vehicleFitYears specifications shortDescription description')
    .lean();

  const totals = { active: products.length, noFit: 0, withFit: 0, fits: 0, keep: 0, fill: 0, approved: 0, suggest: 0, staff: 0 };
  const csvRows = [];
  const writes = [];

  for (const p of products) {
    const { rows, next } = planProductFitYears(p, vehiclesById, approved);
    const url = `${SITE}/products/${p.slug}`;
    if (!rows.length) {
      totals.noFit += 1;
      csvRows.push({ action: 'no vehicle linked', product: p.name, url, product_id: String(p._id) });
      continue;
    }
    totals.withFit += 1;
    for (const r of rows) {
      totals.fits += 1;
      totals[r.action] += 1;
      csvRows.push({
        approve: '',
        year_from: r.yearFrom ?? '',
        year_to: r.yearTo ?? '',
        action: r.action,
        confidence: r.confidence,
        product: p.name,
        vehicle: r.vehicle,
        evidence: r.evidence,
        url,
        product_id: String(p._id),
        vehicle_id: r.vehicleId,
      });
    }
    if (next) writes.push({ product: p, next, rows });
  }

  const withYears = totals.keep + totals.fill + totals.approved;
  console.log('── Totals ──────────────────────────────────────────');
  console.log(`Active products:                 ${totals.active}`);
  console.log(`  with no vehicle linked:        ${totals.noFit}`);
  console.log(`  with at least one vehicle:     ${totals.withFit}  (${totals.fits} product × vehicle fits)`);
  console.log(`Fits that already have years:   ${totals.keep}`);
  console.log(`Fits this run fills:             ${totals.fill} from title/spec${totals.approved ? ` + ${totals.approved} staff-approved` : ''}`);
  console.log(`Fits with a suggestion for staff: ${totals.suggest}`);
  console.log(`Fits with nothing to go on:      ${totals.staff}`);
  console.log(`After this run: ${withYears} of ${totals.fits} fits have years.`);
  console.log(`Products changed: ${writes.length}`);

  const sample = (action, n = 6) => csvRows.filter((r) => r.action === action).slice(0, n);
  for (const [label, action] of [['Will fill', 'fill'], ['Suggestions for staff', 'suggest'], ['Needs staff', 'staff']]) {
    const s = sample(action);
    if (!s.length) continue;
    console.log(`\n${label}:`);
    s.forEach((r) => console.log(`  ${r.product} → ${r.vehicle}: ${formatFitYears({ yearFrom: r.year_from || null, yearTo: r.year_to === '' ? null : r.year_to }) || '—'}${r.evidence ? `   [${r.evidence.slice(0, 90)}]` : ''}`));
  }

  if (REPORT) {
    const order = { fill: 0, approved: 1, suggest: 2, staff: 3, keep: 4, 'no vehicle linked': 5 };
    csvRows.sort((a, b) => (order[a.action] - order[b.action]) || a.product.localeCompare(b.product));
    const body = [CSV_COLUMNS.join(','), ...csvRows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(','))].join('\n');
    fs.writeFileSync(REPORT, `${body}\n`);
    console.log(`\nCSV for staff: ${path.resolve(REPORT)}`);
  }

  if (!APPLY) {
    console.log('\nDRY RUN — nothing written. Re-run with --apply to write the "fill" rows.');
    return;
  }
  if (!writes.length) {
    console.log('\nNothing to write.');
    return;
  }

  // Journal BEFORE the first write; if it cannot be saved, nothing is written.
  const journalPath = path.resolve(`backfill-vehicle-fit-years.${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const journal = {
    startedAt: new Date().toISOString(),
    target: targetDescription(uri),
    entries: writes.map(({ product, next }) => ({
      productId: String(product._id),
      name: product.name,
      slug: product.slug,
      before: product.vehicleFitYears ?? null,
      after: next.map((r) => ({ vehicle: new mongoose.Types.ObjectId(r.vehicle), yearFrom: r.yearFrom, yearTo: r.yearTo })),
    })),
  };
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  console.log(`\nRollback journal: ${journalPath}`);
  console.log(`  undo: railway run -s EcommerceAutobacs node scripts/backfill-vehicle-fit-years.js --rollback=${journalPath}`);

  let written = 0;
  const skipped = [];
  const slugs = [];
  for (const entry of journal.entries) {
    // Conditional on the value we read: a concurrent admin edit wins.
    const filter = entry.before === null
      ? { _id: entry.productId, vehicleFitYears: { $exists: false } }
      : { _id: entry.productId, vehicleFitYears: entry.before };
    const res = await Product.updateOne(filter, { $set: { vehicleFitYears: entry.after } });
    if (res.modifiedCount === 1) { written += 1; slugs.push(entry.slug); } else skipped.push(entry.name);
  }
  console.log(`\nWritten: ${written} product(s). Skipped (edited during the run): ${skipped.length}`);
  skipped.slice(0, 20).forEach((n) => console.log(`  - ${n}`));
  if (slugs.length) await purgeCaches(slugs);
}

main()
  .catch((err) => {
    console.error('[backfill-vehicle-fit-years] failed:', err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
