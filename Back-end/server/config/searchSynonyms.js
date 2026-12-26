// Search synonym dictionary.
//
// Restores WooCommerce-style recall: a shopper searching a colloquial term (e.g.
// "lights") should match products indexed under related terms ("lighting", "lamp",
// "led", "headlight"...). Seeded from the frontend category patterns
// (Front-end/web/src/lib/categoryMapping.ts) and the backend CATEGORY_MAPPING_RULES.
//
// Used now by the MongoDB search path (services/searchService.js) and intended to
// also feed the Elasticsearch synonym analyzer when ES is enabled (Phase 2).
//
// Groups are bidirectional: any term in a group expands to all terms in that group.
// Keep entries lowercase; matching is case-insensitive.

export const SYNONYM_GROUPS = [
  ['lights', 'light', 'lighting', 'lamp', 'lamps', 'led', 'headlight', 'headlights', 'taillight', 'taillights', 'foglight', 'foglights', 'fog lamp', 'drl', 'ambient light', 'ambient lights'],
  // 'sterio' is a misspelling: no product name says "stereo", so typo tolerance has
  // nothing to match and only this group's category lookup can answer it.
  ['audio', 'sound', 'sound system', 'speaker', 'speakers', 'subwoofer', 'sub', 'amplifier', 'amp', 'stereo', 'sterio', 'head unit'],
  // Spelling variants of "body kit" only. bumper / spoiler / splitter / diffuser
  // were previously in this group as mutual synonyms, which meant a search for
  // "spoiler" also returned every bumper (and vice-versa) — they are DISTINCT
  // part types, not synonyms. Recall for each is carried by its own name/category
  // match, not by cross-expanding into the others.
  ['bodykit', 'body kit', 'body kits', 'body-kit'],
  ['suspension', 'shock', 'shocks', 'shock absorber', 'coilover', 'coilovers', 'strut', 'struts', 'lowering spring'],
  ['performance', 'tuning', 'exhaust', 'intake', 'turbo', 'ecu'],
  ['exterior', 'exterior styling', 'trim', 'molding'],
  ['interior', 'cabin', 'dashboard', 'seat cover', 'floor mat', 'floor mats'],
  ['accessories', 'accessory', 'add-on', 'add ons'],
  ['protection kit', 'protection-kit', 'ppf', 'paint protection', 'guard'],
  ['roof top', 'roof-top', 'roof rack', 'roof box', 'roof carrier'],
  ['winch', 'recovery winch'],
  ['portable fridge', 'car fridge', 'cooler'],
];

/**
 * How each group is exposed to Atlas Search.
 *
 * This is NOT a mechanical conversion of SYNONYM_GROUPS, and it must not become
 * one. Those groups were built for the old query-time expansion, which was only
 * ever applied to SINGLE-TOKEN queries precisely because expanding them
 * bidirectionally over-recalled — "spoiler" pulled in every bumper and returned
 * 151 results. Atlas applies synonyms to EVERY query, so shipping all of these as
 * `equivalent` would reintroduce that bug on a much wider surface.
 *
 * Two mapping types, chosen per group:
 *
 *  - `equivalent` — the terms genuinely mean the same thing (spelling variants,
 *    plurals, abbreviations). Expansion is safe in both directions.
 *
 *  - `explicit` — a BROAD term should reach specific products, but not the
 *    reverse. "lights" should find headlights; "headlight" must NOT expand back
 *    into every lamp, fog light and ambient strip. One-way is the whole point.
 *
 * Groups that are neither — where the members are simply DIFFERENT PRODUCTS
 * ('performance/exhaust/turbo/ecu', 'interior/dashboard/floor mat') — are
 * deliberately ABSENT. They were never synonyms; they were category hints, and the
 * category-resolution lane in resolveQueryEntities already covers that intent
 * against the real taxonomy. Encoding them here would make "exhaust" match a turbo.
 */
export const ATLAS_SYNONYM_MAPPINGS = [
  // ── Equivalent: spelling and morphological variants only ───────────────────
  { mappingType: 'equivalent', synonyms: ['bodykit', 'body kit', 'body kits', 'body-kit'] },
  { mappingType: 'equivalent', synonyms: ['accessories', 'accessory', 'add-on', 'add ons', 'addon'] },
  { mappingType: 'equivalent', synonyms: ['winch', 'recovery winch'] },
  { mappingType: 'equivalent', synonyms: ['ppf', 'paint protection film', 'paint protection'] },
  { mappingType: 'equivalent', synonyms: ['drl', 'daytime running light', 'daytime running lamp'] },
  { mappingType: 'equivalent', synonyms: ['coilover', 'coilovers', 'coil over'] },
  { mappingType: 'equivalent', synonyms: ['floor mat', 'floor mats', 'floor liner', 'floorliner'] },
  { mappingType: 'equivalent', synonyms: ['seat cover', 'seat covers', 'seat cover set'] },
  { mappingType: 'equivalent', synonyms: ['roof rack', 'roof racks', 'roof carrier'] },
  { mappingType: 'equivalent', synonyms: ['tail light', 'taillight', 'tail lights', 'taillights', 'tail lamp'] },
  { mappingType: 'equivalent', synonyms: ['head light', 'headlight', 'head lights', 'headlights', 'head lamp', 'headlamp'] },
  { mappingType: 'equivalent', synonyms: ['fog light', 'foglight', 'fog lights', 'foglights', 'fog lamp'] },
  { mappingType: 'equivalent', synonyms: ['shock absorber', 'shock', 'shocks', 'damper'] },
  { mappingType: 'equivalent', synonyms: ['subwoofer', 'sub woofer', 'sub-woofer'] },
  { mappingType: 'equivalent', synonyms: ['amplifier', 'amp'] },
  { mappingType: 'equivalent', synonyms: ['portable fridge', 'car fridge', 'car refrigerator'] },

  // ── Explicit: broad term → specific products, ONE WAY ──────────────────────
  // The reverse direction is what caused the over-recall, so it is not granted.
  {
    mappingType: 'explicit',
    input: ['lights', 'light', 'lighting'],
    synonyms: ['lamp', 'led', 'headlight', 'taillight', 'foglight', 'drl'],
  },
  {
    mappingType: 'explicit',
    input: ['audio', 'sound', 'sound system'],
    synonyms: ['speaker', 'subwoofer', 'amplifier', 'stereo', 'head unit'],
  },
  {
    mappingType: 'explicit',
    input: ['suspension'],
    synonyms: ['shock absorber', 'coilover', 'strut', 'lowering spring'],
  },
  {
    mappingType: 'explicit',
    input: ['protection kit', 'protection-kit'],
    synonyms: ['ppf', 'paint protection', 'guard'],
  },
];

/**
 * Multi-word part names that mean the same part.
 *
 * ATLAS_SYNONYM_MAPPINGS cannot carry these. The engine expands one query token at
 * a time (see buildSynonymClause), so "tail lamp" reaches it as "tail" and then
 * "lamp", and a mapping keyed on the pair never fires. Measured on prod 2026-12-26:
 * "innova crysta tail lamp" → 2 products, "innova crysta tail light" → 6;
 * "hilux head lamp" matched nothing strictly and fell back to a BMW headlight.
 *
 * Keep this to true equivalents, singular and lowercase. Each entry widens recall.
 */
export const PHRASE_EQUIVALENTS = [
  ['tail light', 'tail lamp', 'taillight'],
  // "headlite" is a misspelling too many letters away for the typo tolerance.
  ['head light', 'head lamp', 'headlight', 'headlamp', 'headlite'],
  ['fog light', 'fog lamp', 'foglight'],
  ['side step', 'running board', 'sidestep'],
];

const singular = (token) => String(token).toLowerCase().replace(/s$/, '');

/**
 * Other ways to phrase a tokenised query, using PHRASE_EQUIVALENTS.
 * ['crysta', 'tail', 'lamps'] → [['crysta','tail','light'], ['crysta','taillight']]
 *
 * @param {string[]} tokens
 * @returns {string[][]} alternative token lists; empty when no known phrase is present
 */
export function phraseAlternatives(tokens) {
  const original = tokens.map(singular);
  let variants = [original];

  for (const group of PHRASE_EQUIVALENTS) {
    const members = group.map((phrase) => phrase.split(' '));
    variants = variants.flatMap((variant) => {
      // Mark every spelling of the part, then write each spelling into the marks.
      const marked = [];
      for (let i = 0; i < variant.length;) {
        const hit = members.find((m) => m.every((word, k) => variant[i + k] === word));
        marked.push(hit ? null : variant[i]);
        i += hit ? hit.length : 1;
      }
      if (!marked.includes(null)) return [variant];
      return members.map((m) => [...new Set(marked.flatMap((t) => (t === null ? m : [t])))]);
    });
  }

  const seen = new Set([original.join(' ')]);
  return variants.filter((variant) => {
    const key = variant.join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Filler words that carry no product intent. Stripped from a query before matching
// so "tailgate spoiler FOR hilux" is treated as [tailgate, spoiler, hilux] and a
// required-terms match isn't distorted by a word almost no product name contains.
// Deliberately conservative — words like "kit"/"set"/"pair" are meaningful in this
// catalog ("body kit") and are NOT stopwords.
export const STOPWORDS = new Set([
  'for', 'the', 'a', 'an', 'and', 'or', 'with', 'of', 'to', 'in', 'on', 'my', 'your', 'me',
]);

/**
 * Reduce a raw query to its content tokens (lowercased, stopwords removed).
 * Never returns an empty list for a non-empty query — if every token is a
 * stopword (e.g. "for the"), the original tokens are kept so the search still runs.
 *
 * @param {string} term - Raw user search term
 * @returns {string[]} Lowercase content tokens
 */
export function contentTokens(term) {
  if (!term || typeof term !== 'string') return [];
  const tokens = term.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const filtered = tokens.filter((t) => !STOPWORDS.has(t));
  return filtered.length ? filtered : tokens;
}

// Build a flat index: term -> Set of all terms in every group that contains it.
const synonymIndex = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const key = term.toLowerCase();
    if (!synonymIndex.has(key)) {
      synonymIndex.set(key, new Set());
    }
    const bucket = synonymIndex.get(key);
    group.forEach(t => bucket.add(t.toLowerCase()));
  }
}

/**
 * Expand a search term into itself plus any known synonyms.
 * Matches on the whole trimmed phrase and on each individual word, so multi-word
 * queries like "ambient lights" still pick up the "lights" synonym group.
 * Unknown terms pass through unchanged (always includes the original term).
 *
 * @param {string} term - Raw user search term
 * @returns {string[]} Deduplicated lowercase list of terms to search (original first)
 */
export function expand(term) {
  if (!term || typeof term !== 'string') return [];

  const original = term.trim().toLowerCase();
  if (!original) return [];

  const result = new Set([original]);

  // Whole-phrase match.
  const phraseSynonyms = synonymIndex.get(original);
  if (phraseSynonyms) {
    phraseSynonyms.forEach(s => result.add(s));
  }

  // Per-word match so phrases still trigger relevant groups.
  for (const word of original.split(/\s+/)) {
    const wordSynonyms = synonymIndex.get(word);
    if (wordSynonyms) {
      wordSynonyms.forEach(s => result.add(s));
    }
  }

  return Array.from(result);
}

export default { SYNONYM_GROUPS, expand, STOPWORDS, contentTokens };
