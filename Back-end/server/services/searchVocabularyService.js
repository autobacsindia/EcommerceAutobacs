/**
 * Keeps the catalogue vocabulary used by utils/searchRewrite.js in memory.
 *
 * About a thousand products' names, brands, SKUs, tags and model labels: one small
 * read every few minutes per server, no per-search cost. It is an improvement to
 * search, never a requirement for it — any failure returns null and the search runs
 * on the words exactly as typed.
 */
import Product from '../models/Product.js';
import Vehicle from '../models/Vehicle.js';
import { SYNONYM_GROUPS, PHRASE_EQUIVALENTS } from '../config/searchSynonyms.js';
import { KNOWN_VEHICLE_WORDS } from '../config/searchVehicleWords.js';
import { buildVocabulary } from '../utils/searchRewrite.js';

const FRESH_MS = 10 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;
const READ_TIMEOUT_MS = 3000;

let cache = { vocab: null, checkedAt: 0, failed: false };
let loading = null;

/** Test seam. Pass a vocabulary to use it, or nothing to forget the current one. */
export function __setSearchVocabulary(vocab = null) {
  cache = { vocab, checkedAt: vocab ? Date.now() : 0, failed: false };
  loading = null;
}

async function load() {
  try {
    const [products, vehicles] = await Promise.all([
      Product.find({ isActive: true })
        .select('-_id name brand sku tags variants.label').maxTimeMS(READ_TIMEOUT_MS).lean(),
      Vehicle.find({}).select('-_id make model').maxTimeMS(READ_TIMEOUT_MS).lean(),
    ]);
    const vocab = buildVocabulary(products, {
      vehicleWords: [...vehicles.flatMap((v) => [v.make, v.model]), ...KNOWN_VEHICLE_WORDS],
      protectedWords: [...SYNONYM_GROUPS.flat(), ...PHRASE_EQUIVALENTS.flat()],
    });
    cache = { vocab, checkedAt: Date.now(), failed: false };
  } catch (error) {
    // Keep a previous vocabulary: words we knew ten minutes ago are still words.
    if (!cache.failed) console.warn('[SearchVocabulary] Could not read the catalogue words:', error.message);
    cache = { ...cache, checkedAt: Date.now(), failed: true };
  }
  return cache.vocab;
}

/**
 * The current vocabulary, or null. Only the first search after a start waits for it;
 * after that a stale copy is served while a new one is read behind it.
 */
export async function getSearchVocabulary() {
  const age = Date.now() - cache.checkedAt;
  if (cache.checkedAt && age < (cache.failed ? RETRY_AFTER_FAILURE_MS : FRESH_MS)) return cache.vocab;
  if (!loading) loading = load().finally(() => { loading = null; });
  return cache.vocab ?? loading;
}

/**
 * The vocabulary if a customer search has already loaded it, else null. Never reads
 * the catalogue: staff lists and duplicate checks must not pay for a scan, and the
 * MongoDB fallback runs exactly when the database can least afford one.
 */
export function peekSearchVocabulary() {
  return cache.vocab;
}
