/**
 * MongoDB Atlas Search adapter.
 *
 * Implements the exact contract services/searchService.js consumes from
 * elasticsearchService — isConnected, searchProducts, getIndexedDocumentCount,
 * getSearchSuggestions, logSearchQuery, getSearchAnalytics — so the engine can be
 * swapped behind SEARCH_ENGINE without touching a single caller. All of
 * searchService's fallback logic, category-subtree expansion, path metrics and
 * divergence warnings are engine-agnostic and stay exactly as they are; that code
 * is what keeps Mongo and the index answering the same URL identically, and this
 * migration deliberately does not go near it.
 *
 * ── What changes, and why it is safer ─────────────────────────────────────────
 *
 * Elasticsearch held a SEPARATE, hand-built copy of every product, written by
 * indexProduct() and kept current by a BullMQ job that every write path had to
 * remember to enqueue. `updateMany` and `bulkWrite` bypass Mongoose middleware, so
 * "remember to enqueue" was a rule enforced by code review and nothing else — and
 * it has failed in production more than once.
 *
 * Atlas Search indexes the products collection itself, driven by change streams.
 * There is no copy, no enqueue, and no way for a write path to forget. The entire
 * class of index-drift bug stops existing rather than being fixed.
 *
 * Two consequences follow from indexing the REAL document, and both are handled
 * below rather than papered over:
 *
 *  1. `categories` and `compatibleVehicles` are ObjectId refs, not the
 *     denormalized `{name, slug}` / `vehicle_makes` strings ES carried. Every
 *     name/slug the storefront sends is resolved to ObjectIds at QUERY time. This
 *     is why the ES category-slug drift cannot recur: the filter now compares the
 *     same identifiers MongoDB compares.
 *
 *  2. ES indexed ONLY active products, so "absent from the index" WAS the
 *     visibility rule. Atlas indexes drafts too, so that rule is now an explicit
 *     isActive filter applied to every public query. See buildFilters.
 */

import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Vehicle from '../models/Vehicle.js';
import categoryMappingService from './categoryMappingService.js';
import { expand as expandSynonyms, phraseAlternatives } from '../config/searchSynonyms.js';
import { normalizeImages, sanitizeQuery, pickCorrection, resolveSearchTerm, hasSearchableText } from '../utils/searchHelpers.js';
import { NON_PURCHASABLE_STOCK, PURCHASABLE_STOCK } from '../utils/stockStatus.js';
import { ATLAS_SEARCH_INDEX_NAME, ATLAS_SYNONYM_MAPPING_NAME } from '../config/atlasSearchIndex.js';
import { getRedisClient } from './cacheService.js';
import { getSearchVocabulary } from './searchVocabularyService.js';
import { rewriteSearch, isPartNumber } from '../utils/searchRewrite.js';

/**
 * The path used to express "match nothing" as `mustNot: [{ exists: { path } }]`.
 *
 * Two properties are load-bearing and neither is obvious, which is why this is a
 * named constant asserted against the index definition rather than a literal:
 *
 *  1. It MUST be declared in the index. `mappings.dynamic` is false, and an
 *     `exists` on an unmapped path matches nothing — so mustNot would exclude
 *     nothing and the clause would mean the OPPOSITE of "match nothing". That is
 *     exactly what shipped with `_id` (see buildFilters).
 *  2. EVERY indexed document must carry it, or the clause only excludes part of
 *     the set. `isActive` qualifies: it has a schema default and every public
 *     query already filters on it.
 *
 * Enforced by tests, NOT at import time. A boot-time throw would take the whole
 * API down — payments included — for a search-facet config edit, and it would only
 * ever validate the DECLARED definition: `createSearchIndex` no-ops on an existing
 * index, so declared and live can differ and the throw would give false confidence
 * about the failure that actually bites. The real coverage is layered:
 *
 *   • atlasFacets.test.js / atlasSearchService.queryBuilder.test.js assert this path
 *     is present in the declared mappings.
 *   • `npm run audit-atlas-search-index` diffs declared against LIVE.
 *   • `npm run verify-atlas-search` asserts an unresolvable vehicle filter really
 *     returns 0 against the live cluster — the only check that can catch the
 *     inverted clause, since the wrong query parses perfectly.
 */
export const MATCH_NOTHING_PATH = 'isActive';

/**
 * Field weights for free-text recall, carried over verbatim from the
 * Elasticsearch HIGH_SIGNAL list (name^3, brand^2, sku^2, tags^1.5).
 *
 * `vehicle_models.text^3` and `vehicle_makes.text^2` are absent by design: those
 * fields only ever existed because indexProduct flattened the vehicle refs into
 * strings. Their job — "a search for 'hilux' should find products that fit a
 * Hilux" — is done by the vehicle recall lane, which resolves the token to
 * Vehicle ObjectIds and matches `compatibleVehicles` directly. Same intent,
 * matched against the authoritative reference rather than a copied-out string.
 */
export const HIGH_SIGNAL_FIELDS = [
  { path: 'name', boost: 3 },
  { path: 'brand', boost: 2 },
  { path: 'sku', boost: 2 },
  { path: 'tags', boost: 1.5 },
  // A variable product's selectable model names. Added 2026-09-17; see the
  // `variants` mapping in config/atlasSearchIndex.js for why they were invisible.
  //
  // Boosted BELOW `name` deliberately. A product actually CALLED "BMW X5 Body Kit"
  // must outrank one that merely lists the X5 among 13 options — at 3 it would
  // have tied a 13-model air filter with a dedicated X5 product, which is worse
  // than the miss this fixes.
  //
  // Three existing behaviours make this safe, each pinned by a test rather than
  // trusted:
  //  • buildSynonymClause filters to name/tags, so model codes never expand
  //    through the synonym mapping ("x5" must never become a category term).
  //  • fuzzyFor returns null under 5 chars, so "x5"/"f10"/"g05" match EXACTLY and
  //    cannot fuzz into "x3"/"x6" — the codes are short by nature.
  //  • relaxation rung 0 requires EVERY token (requiredTokensForLevel), so this
  //    field can only help a product satisfy a token it would otherwise fail; it
  //    cannot loosen the AND. Over-recall risk is therefore concentrated in
  //    single-token queries, which is where the golden ceilings in
  //    scripts/verify-search-relevance.js do the guarding.
  { path: 'variants.label', boost: 1.5 },
];

/**
 * Reproduce Elasticsearch's `fuzziness: 'AUTO:5,8'` with `prefix_length: 2`.
 *
 * AUTO:5,8 means: under 5 chars → NO edits, 5–8 chars → 1 edit, over 8 → 2 edits.
 * Atlas has no AUTO, so the bucketing is done explicitly — which is the only way
 * to preserve the two behaviours the ES comment calls out as load-bearing:
 * sub-5-char tokens stay exact so "thor" never matches "thar", and prefixLength 2
 * keeps the first two characters fixed so "led" cannot fuzzy into "red"/"bed".
 *
 * A word containing a digit is always exact. It is a part number, a size or a model,
 * and one character away is a different thing: "xuv700" was returning XUV500
 * suspension as a direct match.
 *
 * @returns {{maxEdits: number, prefixLength: number, maxExpansions: number}|null}
 *          null means "match this token exactly" — Atlas rejects maxEdits: 0.
 */
export function fuzzyFor(token) {
  const len = String(token || '').length;
  if (len < 5 || /\d/.test(token)) return null;
  return { maxEdits: len <= 8 ? 1 : 2, prefixLength: 2, maxExpansions: 50 };
}

/**
 * Elasticsearch's `minimum_should_match: '2<70%'`, resolved to an integer.
 *
 * ⚠ This is no longer the FIRST-PASS rule — it is rung 1 of the relaxation
 * ladder (see requiredTokensForLevel). It was the default until 2026-09-16, and
 * as a default it was wrong for a storefront: at 3 tokens it requires only 2, so
 * "bmw steering wheel" admitted every steering wheel in the catalogue on
 * steering+wheel alone and the brand the shopper actually typed became optional.
 * Measured on prod: `bmw steering` (2 tokens, all required) → 10 results,
 * `bmw steering wheel` (3 tokens, 2 required) → 38. Adding a more specific word
 * made the result set nearly 4x LARGER, which is the signature of the bug.
 *
 * It remains exactly right as a FALLBACK, which is what it is now: once a strict
 * pass has returned nothing, "tolerate one missing or typo'd word" is precisely
 * the recovery you want before widening any further.
 */
export function minimumTokensRequired(tokenCount) {
  if (tokenCount <= 2) return tokenCount;
  // ROUNDS DOWN, matching Elasticsearch: "the number computed from the percentage
  // is rounded down and used as the minimum". Rounding up instead would require
  // all 3 tokens of a 3-token query (ceil(2.1) = 3) and destroy the very tolerance
  // this rule exists for — "tolerates one missing/typo'd word on longer queries".
  // Floored at 1 so a percentage can never demand zero clauses.
  return Math.max(1, Math.floor(tokenCount * 0.7));
}

/**
 * The relaxation ladder: how many tokens a document must carry at each rung.
 *
 * Every extra word a shopper types is an attempt to NARROW. A storefront that
 * answers a longer query with a larger result set has inverted the one thing the
 * shopper was trying to say, and they read that as "this shop doesn't stock what
 * I asked for" rather than "this search is loose". So recall starts strict and
 * widens only when strict found nothing:
 *
 *   rung 0 — every token. Where the overwhelming majority of searches resolve.
 *   rung 1 — the ES 2<70% rule. Tolerates one missing/typo'd word.
 *   rung 2 — any single token, and entity lanes return to recall (buildRecall).
 *            Last resort; the storefront labels it "showing related results".
 *
 * This is also engine PARITY, not a new policy. The MongoDB fallback in
 * searchService.buildBaseQuery has always required every token on a multi-word
 * query ("$and of per-token $or … what stops 'spoiler' from dragging in every
 * bumper"). Atlas drifted from that during the ES→Atlas migration by adopting
 * 70% as its default. Rung 0 restores the model both engines documented.
 *
 * Widening is strictly monotonic, which buys a guarantee worth stating: no query
 * that returns results today can return an empty page after this change, because
 * rung 1 IS today's rule and rung 2 is wider still.
 */
export function requiredTokensForLevel(tokenCount, relaxLevel = 0) {
  if (tokenCount <= 0) return 0;
  if (relaxLevel <= 0) return tokenCount;
  if (relaxLevel === 1) return minimumTokensRequired(tokenCount);
  return 1;
}

/**
 * Which rungs are worth EXECUTING for a query of this length.
 *
 * Each rung is a real round trip to Atlas (~110 ms measured), so a rung that
 * builds a query identical to the one before it is pure latency for no new
 * result. Two such duplicates are skipped:
 *
 *  • ONE token — every rung is identical, so the ladder is just [0]. The 70% rule
 *    returns 1 for a single token, rung 2 requires 1, and `tokenVehicleIds` is
 *    always empty (the whole query IS the token, so the phrase match claims the
 *    ids and the per-token set dedupes to nothing). There is literally nothing
 *    left to relax: a one-word search either matches or genuinely has no answer,
 *    and re-asking cannot change that. Returning [0, 2] here — as this did until
 *    2026-09-16 — spent a second Atlas round trip on 44.2% of all traffic's
 *    misses to re-ask a question already answered.
 *
 *  • TWO tokens — rung 1 only. minimumTokensRequired(2) === 2 === rung 0, and the
 *    vehicle demotion flips at rung 2 rather than rung 1, so rung 1 rebuilds rung
 *    0 exactly. These go straight from strict to last-resort.
 *
 * Only 3+ tokens, where 70% actually differs, pay for the middle rung.
 *
 * A query with no text never ladders at all: a filters-only browse returning
 * nothing is a genuine empty set, not a recall failure, and widening recall
 * cannot conjure a product that passes the filters.
 *
 * @returns {number[]} relax levels to try in order, stopping at the first hit.
 */
export function relaxationLadder(tokenCount) {
  if (tokenCount <= 1) return [0];
  if (tokenCount === 2) return [0, 2];
  return [0, 1, 2];
}

/**
 * One token, matched across the weighted high-signal fields.
 *
 * The nesting matters. Atlas counts `minimumShouldMatch` in CLAUSES, so a flat
 * list of (token × field) clauses would let a single token matching three fields
 * satisfy a requirement of three tokens — quietly restoring the OR-explosion the
 * precision work removed. Wrapping each token's per-field alternatives in their
 * own compound makes one token count as exactly one clause, while still scoring
 * as the sum of the fields it hit.
 */
export function buildTokenClause(token, { fuzzy = true } = {}) {
  const fuzziness = fuzzy ? fuzzyFor(token) : null;
  return {
    compound: {
      should: HIGH_SIGNAL_FIELDS.map((field) => ({
        text: {
          query: token,
          path: field.path,
          ...(fuzziness ? { fuzzy: fuzziness } : {}),
          score: { boost: { value: field.boost } },
        },
      })),
      minimumShouldMatch: 1,
    },
  };
}

/**
 * One token, expanded through the index's synonym mappings.
 *
 * A SEPARATE clause rather than an option on buildTokenClause, because Atlas
 * rejects `synonyms` and `fuzzy` in the same `text` operator. Trying to fold them
 * together produces a query the cluster refuses — and searchService catches engine
 * errors and serves the MongoDB fallback, so the symptom would be "search works
 * but every query is a full collection scan", not an error anyone sees.
 *
 * Scored BELOW the literal lane (1 vs 3 on name): a product that actually contains
 * the typed word must outrank one reached only through a synonym.
 */
export function buildSynonymClause(token) {
  return {
    compound: {
      should: HIGH_SIGNAL_FIELDS.filter((f) => f.path === 'name' || f.path === 'tags').map((field) => ({
        text: {
          query: token,
          path: field.path,
          synonyms: ATLAS_SYNONYM_MAPPING_NAME,
          score: { boost: { value: field.boost / 3 } },
        },
      })),
      minimumShouldMatch: 1,
    },
  };
}

/**
 * A whole alternative phrasing of the query ("tail lamp" typed, "tail light" here).
 *
 * Every token is required, so this is as strict as the query it stands in for.
 * No fuzziness, and scored like the synonym lane: a product carrying the shopper's
 * own words must outrank one reached through an equivalent.
 *
 * phraseAlternatives returns singulars and the index does not stem, so each token
 * also asks for its plural: "light" alone misses "Cayenne Style Tail Lights".
 */
export function buildPhraseAlternativeLane(tokens) {
  return {
    compound: {
      should: tokens.map((token) => ({
        compound: {
          should: HIGH_SIGNAL_FIELDS.map((field) => ({
            text: { query: [token, `${token}s`], path: field.path, score: { boost: { value: field.boost / 3 } } },
          })),
          minimumShouldMatch: 1,
        },
      })),
      minimumShouldMatch: tokens.length,
    },
  };
}

/**
 * The same search with one or more words spaced differently ("foamcell" for "foam
 * cell"), from utils/searchRewrite.js. An entry with a space must match as a phrase:
 * "foam cell" stands for "foamcell" only when the two words sit together.
 *
 * As strict as the search it stands in for: every entry required, no fuzziness.
 *
 * Its score is next to nothing unless these are the shopper's own words. A product
 * that already matched must not climb for also carrying the other spelling (that
 * reshuffled "ironman" and "body kit"), so what this lane adds goes to the end.
 */
export function buildSpellingLane(entries, typedText = null) {
  const weight = entries.join(' ') === typedText ? 1 / 3 : 0.001;
  const withPlural = (entry) => (/[a-rt-z]$/.test(entry) ? [entry, `${entry}s`] : [entry]);
  return {
    compound: {
      should: entries.map((entry) => ({
        compound: {
          should: HIGH_SIGNAL_FIELDS.map((field) => ({
            [entry.includes(' ') ? 'phrase' : 'text']: {
              query: withPlural(entry), path: field.path, score: { boost: { value: field.boost * weight } },
            },
          })),
          minimumShouldMatch: 1,
        },
      })),
      minimumShouldMatch: entries.length,
    },
  };
}

/**
 * The recall lanes — the clauses that decide WHICH documents come back.
 *
 * A product qualifies via ANY lane (the lanes are OR'd with
 * minimumShouldMatch: 1), mirroring the Elasticsearch structure exactly:
 *
 *  1. Fuzzy, partial — most tokens present in a single high-signal field.
 *  2. Exact, complete — every token present somewhere across those fields.
 *     Redundant for ≤2 tokens (lane 1 already requires all of them) but it
 *     scores a complete exact match above a 70% fuzzy one, which is the point.
 *  3. Category — the query names a category; its whole subtree qualifies.
 *  4. Vehicle — the query names a make or model; products fitting it qualify.
 *
 * Lanes 3 and 4 are the ObjectId re-expression of what ES did with denormalized
 * strings, and they are strictly more accurate: a category matches because it IS
 * that category, not because its display name happened to tokenize the same way.
 */
export function buildRecall({
  tokens,
  categoryIds = [],
  vehicleIds = [],
  tokenVehicleIds = [],
  vehicleTokens = [],
  synonymCategoryIds = [],
  relaxLevel = 0,
  synonymsAvailable = false,
  alternatives = [],
  typedText = null,
}) {
  const lanes = [];

  if (tokens.length > 0) {
    lanes.push({
      compound: {
        should: tokens.map((t) => buildTokenClause(t, { fuzzy: true })),
        // The rung decides how many of these tokens a product must carry: all of
        // them (0) → 70% (1) → any one (2). See requiredTokensForLevel.
        //
        // Widening is the standard zero-result recovery every large storefront
        // runs (Algolia calls it removeWordsIfNoResults): a query like "tailgate
        // spoiler hilux" that names a real intent but no single product should
        // degrade to related results, not to an empty grid.
        //
        // It is applied ONLY on retry, never on the first pass, because widening
        // recall by default is precisely what produced "151 results for spoiler"
        // — and, later, 38 results for "bmw steering wheel".
        minimumShouldMatch: requiredTokensForLevel(tokens.length, relaxLevel),
      },
    });

    lanes.push({
      compound: {
        should: tokens.map((t) => buildTokenClause(t, { fuzzy: false })),
        minimumShouldMatch: tokens.length,
      },
    });

    // Synonym lane. Requires ALL tokens to match (after expansion), which is what
    // keeps it a precision-preserving alternative rather than a widening one: it
    // finds "LED Lamp" for "lights", but cannot pull in a product that merely
    // shares one expanded token with the query.
    //
    // Unlike the old query-time expansion this runs for multi-word queries too.
    // That is safe here and was not safe there: expansion happens per token at
    // analysis time instead of OR-ing whole alternate queries into recall, and the
    // one-way `explicit` mappings stop a specific term expanding back into its
    // broad category. See ATLAS_SYNONYM_MAPPINGS.
    //
    // ⚠ GATED ON THE LIVE INDEX, and this is load-bearing rather than defensive.
    // Atlas rejects a query naming a synonym mapping the index does not have —
    // verified: `unknown synonym mapping name "productSynonyms"`. searchService
    // catches engine errors and serves the MongoDB fallback, so shipping this lane
    // before the index redeploy would turn EVERY text search into a silent
    // full-collection scan, with a storefront that still looks fine.
    //
    // Gating removes the deploy-ordering hazard entirely instead of documenting it:
    // the code is safe to ship before the index, and the lane switches itself on
    // within one readiness-cache TTL of the mapping appearing. Defaults to OFF, so
    // anything that does not explicitly know the mapping exists gets the safe query.
    if (synonymsAvailable) {
      lanes.push({
        compound: {
          should: tokens.map((t) => buildSynonymClause(t)),
          minimumShouldMatch: tokens.length,
        },
      });
    }

    // Plain `text` clauses, so unlike the synonym lane this needs nothing deployed
    // on the index and is not gated.
    lanes.push(...phraseAlternatives(tokens).map(buildPhraseAlternativeLane));
    lanes.push(...alternatives.map((entries) => buildSpellingLane(entries, typedText)));
  }

  if (categoryIds.length > 0) {
    lanes.push({
      in: { path: 'categories', value: categoryIds, score: { boost: { value: 2 } } },
    });
  }

  // Synonym expansion is applied ONLY to single-token, category-style queries.
  // For a specific multi-word query synonyms are the bug, not the feature:
  // expanding "spoiler" into every bumper is what returned 151 results. There,
  // literal intent has to win.
  if (synonymCategoryIds.length > 0) {
    lanes.push({
      in: { path: 'categories', value: synonymCategoryIds, score: { boost: { value: 1.5 } } },
    });
  }

  // The hand-rolled synonym NAME lane used to live here — one `text` clause per
  // expanded term, applied only to single-token queries because doing it for
  // longer ones over-recalled badly. buildSynonymClause replaces it with the
  // engine's own analysis-time expansion, which covers every query length and
  // cannot multiply the query, so buildRecall no longer takes `synonymTerms` at
  // all. resolveQueryEntities still RESOLVES synonyms — but only to category ids,
  // for the lane below, which does something the engine cannot: map a term to a
  // taxonomy subtree.

  // ── Vehicle recall ───────────────────────────────────────────────────────
  //
  // `vehicleIds` is the WHOLE-QUERY match: the shopper named the vehicle and
  // nothing else, so every part that fits it is the answer. Unconditional lane.
  if (vehicleIds.length > 0) {
    lanes.push({
      in: { path: 'compatibleVehicles', value: vehicleIds, score: { boost: { value: 2 } } },
    });
  }

  // `tokenVehicleIds` is a vehicle word buried inside a longer query
  // ("bmw steering wheel"). There the vehicle is a NARROWING term, not the
  // request, and the old unconditional lane is what admitted a gear knob, a roof
  // spoiler and an X5 body kit as steering wheels: all three carry the BMW X5
  // fitment id, none carries "steering" or "wheel" anywhere, and the lane has no
  // token requirement at all.
  //
  // The fix is to CONSTRAIN the lane, not delete it. Deleting it (which is what
  // demoting it to a ranking-only boost amounts to — ranking reorders the
  // recalled set, it cannot add to it) silently drops the opposite case: a
  // steering wheel catalogued as fitting the BMW X5 whose name never says "BMW"
  // would become unfindable by "bmw steering wheel", which is precisely the
  // product the shopper wants most.
  //
  // So: fitment AND the tokens the vehicle word did not account for.
  //   "bmw steering wheel" → fits BMW  AND  matches steering + wheel
  // The fitment-only steering wheel is admitted; the BMW gear knob still is not.
  //
  // MEASURED 2026-09-16 on prod: this changes nothing today — for "hilux roof
  // rails" all 9 products excluded by adding "hilux" genuinely do not fit a
  // Hilux (Defender, Ertiga, Innova, Isuzu, universal bars), because fitment data
  // is sparse. It is correctness insurance that pays off as `compatibleVehicles`
  // is populated, and it costs one clause.
  if (tokenVehicleIds.length > 0) {
    const fitment = {
      in: { path: 'compatibleVehicles', value: tokenVehicleIds, score: { boost: { value: 2 } } },
    };
    const vehicleWords = new Set(vehicleTokens.map((t) => String(t).toLowerCase()));
    const residual = tokens.filter((t) => !vehicleWords.has(String(t).toLowerCase()));

    if (relaxLevel >= 2 || residual.length === 0) {
      // Last rung, or the query is nothing but vehicle words ("bmw toyota") — so
      // there is no residual to AND against and fitment alone is the whole intent.
      lanes.push(fitment);
    } else {
      const wanted = {
        compound: {
          should: residual.map((t) => buildTokenClause(t, { fuzzy: true })),
          minimumShouldMatch: requiredTokensForLevel(residual.length, relaxLevel),
        },
      };
      // The other spellings, minus the vehicle: "hilux" + "foamcell" as well as "foam cell".
      const respelled = alternatives
        .map((entries) => entries.filter((e) => !vehicleWords.has(e)))
        .filter((entries) => entries.length > 0)
        .map((entries) => buildSpellingLane(entries));
      lanes.push({
        compound: {
          must: [
            fitment,
            respelled.length > 0
              ? { compound: { should: [wanted, ...respelled], minimumShouldMatch: 1 } }
              : wanted,
          ],
        },
      });
    }
  }

  return lanes;
}

/**
 * Ranking-only clauses. These must never widen the match set — they sit in the
 * outer `should` with no minimumShouldMatch, so they contribute score to
 * documents the recall lanes already admitted and nothing else.
 *
 * This is also where function_score is re-expressed. Elasticsearch used
 * score_mode: sum / boost_mode: sum — ADDITIVE, because the multiplicative
 * default annihilated text relevance for the many migrated products with no
 * reviews and a 0 rating, flattening ranking so the exact-name match never
 * surfaced. An Atlas compound scores as the SUM of its matching clauses, so
 * modelling each popularity signal as its own scored `should` reproduces the
 * additive behaviour natively — there is no multiplicative default to defuse.
 */
export function buildRankingShould({ cleanedQuery, vehicleIds = [], capabilities = EMPTY_CAPABILITIES }) {
  const should = [
    // ── Availability demotion ────────────────────────────────────────────────
    //
    // Atlas has no negative boost, so "sink what nobody can buy" is expressed as a
    // positive constant on what they CAN buy. This is the Atlas expression of the
    // `{ stock: 1 }` primary sort the MongoDB fallback has always applied — without
    // it the two engines ordered the same query differently, and 78 of 931 active
    // products (58 out, 20 backorder) competed for the top slot on text score alone.
    //
    // ── MEASURED 2026-08-31, prod cluster, 931 active products ────────────────
    //
    // Position of the FIRST out-of-stock/backorder hit, by constant:
    //
    //   N=0  spoiler:15  hilux:1  led:—  body kit:2  winch:2  suspension kit:3
    //   N=2  spoiler:—   hilux:1  led:—  body kit:8  winch:7  suspension kit:7
    //   N=5  spoiler:—   hilux:4  led:—  body kit:—  winch:9  suspension kit:9
    //   N=8  spoiler:—   hilux:—  led:—  body kit:—  winch:10 suspension kit:9
    //
    // In-stock relative ordering was UNCHANGED at every N (0 inversions vs the
    // N=0 baseline) — a uniform constant over the in-stock set cannot reorder it,
    // which is the property that makes this safe to apply to every query.
    //
    // 5 is chosen over 8 deliberately. It clears out-of-stock from the top three
    // everywhere, while staying below the exact-name phrase boost of 10 so a
    // genuinely perfect name match is demoted but not buried — backorder items are
    // enquiry-only, not worthless, and burying them discards a real sales lead.
    {
      in: {
        path: 'stock',
        value: [...PURCHASABLE_STOCK],
        score: { constant: { value: 5 } },
      },
    },

    // Popularity and quality nudges, applied whether or not there is query text.
    // `exists` is the carrier clause: documents missing the field simply do not
    // match it and score 0, which is exactly ES's `missing: 0`.
    //
    // NOTE: an `isFastMoving` constant boost of 2 sat here until 2026-09-01. It was
    // removed because the feature is dead — the section that rendered it
    // (ModernFastMovingSection) is referenced only by a jest mock and never mounted.
    // It was not a harmless no-op: exactly 3 of 931 products carry the flag (one of
    // them out of stock, none touched since July), so it was handing three arbitrary
    // products a permanent +2 on EVERY search, including ones where they were
    // irrelevant. See salesScore below for the signal that replaces it.
    {
      exists: {
        path: 'totalReviews',
        score: {
          function: {
            multiply: [
              { log1p: { path: { value: 'totalReviews', undefined: 0 } } },
              { constant: 0.1 },
            ],
          },
        },
      },
    },
    {
      exists: {
        path: 'averageRating',
        score: {
          function: {
            multiply: [
              { path: { value: 'averageRating', undefined: 0 } },
              { constant: 0.5 },
            ],
          },
        },
      },
    },

    // ── Commercial signal ────────────────────────────────────────────────────
    //
    // Trailing, time-decayed sales (services/salesScoreService.js). This is the
    // only clause that distinguishes a best seller from something that has never
    // sold: measured on prod, just 5 of 931 active products carry any review or
    // rating, so the two clauses above are inert for 99.5% of the catalogue.
    //
    // log1p, matching totalReviews: raw units sold is heavy-tailed, and without
    // compression one runaway product would dominate every query it appears in.
    // `undefined: 0` means a product that has never sold simply scores nothing
    // here rather than being penalised.
    //
    // ── MEASURED 2026-09-01, prod, median top-12 score by query ──────────────
    //   spoiler 37-40 | hilux 24-30 | led 24-28 | body kit 55-59 | winch 47-51
    // Adjacent results sit 0.0-1.7 apart. A constant of 0.8 lets a strong seller
    // (log1p(20) ≈ 3.0 → +2.4) move several places without ever overturning the
    // exact-name phrase boost of 10 — popularity should break near-ties, not
    // outrank a product the shopper named outright.
  ];

  // Gated: Atlas rejects a function-score path the index does not map as numeric,
  // and the rejection surfaces as a silent full-collection Mongo scan rather than
  // an error. See readCapabilities.
  if (capabilities.salesScore) {
    should.push({
      exists: {
        path: 'salesScore',
        score: {
          function: {
            multiply: [
              { log1p: { path: { value: 'salesScore', undefined: 0 } } },
              { constant: 0.8 },
            ],
          },
        },
      },
    });
  }

  if (cleanedQuery) {
    // A product literally named like the query must rank first. slop: 2 and
    // boost: 10 are carried over unchanged — this is the clause that fixed
    // exact-name matches ranking below noise.
    should.push({
      phrase: { query: cleanedQuery, path: 'name', slop: 2, score: { boost: { value: 10 } } },
    });
    // Replaces ES `match_phrase_prefix` on name. The autocomplete field type is
    // the edgeGram-backed equivalent and is the same field the suggestion
    // endpoint uses, so partial words rank consistently in both places.
    should.push({
      autocomplete: { query: cleanedQuery, path: 'name', score: { boost: { value: 1 } } },
    });
    // Weak recall only. See the index definition: description is excluded from
    // every recall lane because SEO-stuffed descriptions share common words
    // across the whole catalogue.
    should.push({
      text: { query: cleanedQuery, path: 'description', score: { boost: { value: 0.3 } } },
    });
  }

  if (vehicleIds.length > 0) {
    should.push({
      in: { path: 'compatibleVehicles', value: vehicleIds, score: { boost: { value: 2 } } },
    });
  }

  return should;
}

/**
 * Non-scoring filters. Everything here narrows the set without touching relevance.
 *
 * @param {object} params        the storefront query params
 * @param {object} resolved      ids resolved from names/slugs by the caller
 */
export function buildFilters(params, resolved = {}, exclude = {}) {
  const {
    minPrice, maxPrice, inStock, rating,
    isFeatured, productType,
  } = params;
  const { categoryIds = [], vehicleFilterIds = null } = resolved;

  // Per-dimension exclusion is what makes facets DISJUNCTIVE (OR within a
  // dimension, AND across them). A brand facet counted with the brand filter still
  // applied answers "how many of the brand you already picked", which is useless —
  // every other brand reads 0 and the sidebar becomes a dead end. Counting it with
  // its OWN filter removed answers the question the shopper is actually asking:
  // "what would I get if I picked this instead / as well".
  const {
    excludeBrand = false, excludeCategory = false, excludePrice = false,
    excludeRating = false, excludeVehicle = false, excludeAvailability = false,
  } = exclude;

  const filter = [];
  const mustNot = [];

  // UNCONDITIONAL, and that is a security property rather than a style choice.
  //
  // Elasticsearch only ever held active products, so this rule was implicit in the
  // index's contents. Atlas indexes the WHOLE collection, so this line is the only
  // thing standing between unpublished drafts and the storefront.
  //
  // ⚠ It used to read `includeInactive` out of `params` — and `params` is
  // `req.query` on the public path. So `?includeInactive=true` lifted it: verified
  // against production on 2026-09-16, `/products?limit=1` returned 929 while
  // `/products?limit=1&includeInactive=true` returned 950, publishing 21 draft
  // products to anyone who guessed the parameter name. There was no auth check to
  // fail because the flag was simply believed.
  //
  // Nothing legitimate is lost. The Atlas path is public-ONLY by construction:
  // SearchService gates it with `includeInactive ? null : isConnected()` and routes
  // every admin listing to MongoDB, whose buildBaseQuery takes the flag as a
  // server-supplied OPTION (second argument) rather than reading it from user
  // input. So an admin request never reaches this function, and a public one must
  // never be able to lift the filter. If an admin-facing Atlas path is ever wanted,
  // it is a deliberate decision that passes the flag as an argument — not a query
  // parameter the caller is trusted about.
  filter.push({ equals: { path: 'isActive', value: true } });

  // Both of these were SILENTLY DROPPED before: buildFilters never destructured
  // them, so `?isFeatured=true` produced only the isActive clause and the storefront
  // "View all featured" link answered with the entire catalogue (931 products) under
  // the heading "Featured". SearchService.buildBaseQuery handled both all along, so
  // this was pure engine divergence — the bug appeared the moment SEARCH_ENGINE
  // flipped to atlas and was invisible on the MongoDB fallback.
  //
  // Accepts the string 'true'/'false' the query string carries as well as a real
  // boolean, matching how buildBaseQuery reads the same param.
  if (isFeatured !== undefined && isFeatured !== '') {
    filter.push({ equals: { path: 'isFeatured', value: isFeatured === 'true' || isFeatured === true } });
  }

  // Allowlisted rather than passed through: `productType` reaches the index as a
  // token, and an unrecognised value would filter to nothing instead of being
  // ignored. The list mirrors buildBaseQuery's exactly.
  if (productType && ['simple', 'variable', 'grouped'].includes(productType)) {
    filter.push({ equals: { path: 'productType', value: productType } });
  }

  if (categoryIds.length > 0 && !excludeCategory) {
    filter.push({ in: { path: 'categories', value: categoryIds } });
  }

  // `vehicleFilterIds` is null when no vehicle filter was requested, and an EMPTY
  // ARRAY when one was requested but matched no known vehicle. Those must behave
  // differently: no filter vs. a filter that matches nothing. Collapsing them
  // would silently answer with the whole catalogue as though nothing were
  // selected — the same failure the ES `vehicleType`/`vehicleMake` param mismatch
  // produced. Atlas rejects an empty `in`, so the impossible case is expressed
  // with a mustNot-everything clause instead.
  //
  // ⚠ THE PATH HERE MUST BE A MAPPED FIELD. This clause read `exists: { path: '_id' }`
  // until 2026-09-18, and `_id` is NOT in config/atlasSearchIndex.js `mappings.fields`
  // (the index is `dynamic: false`). An `exists` on an unmapped path matches NOTHING,
  // so mustNot excluded nothing and the vehicle filter evaporated entirely: prod served
  // `?vehicleMake=Ferrari` and `?vehicleMake=BMW&vehicleModel=Fortuner` as the WHOLE
  // 928-product catalogue instead of zero results — precisely the failure the comment
  // above says this branch exists to prevent. It is the same silent class as `score`
  // beside an operator: the query parses, so verify-atlas-search reports ✅.
  // `isActive` is mapped and carried by every indexed document, so mustNot-exists on it
  // removes the whole matched set. Do not "simplify" this back to `_id`.
  if (Array.isArray(vehicleFilterIds) && !excludeVehicle) {
    if (vehicleFilterIds.length > 0) {
      filter.push({ in: { path: 'compatibleVehicles', value: vehicleFilterIds } });
    } else {
      mustNot.push({ exists: { path: MATCH_NOTHING_PATH } });
    }
  }

  const brands = excludeBrand ? [] : normalizeList(params.brand);
  if (brands.length > 0) {
    // The `brand` token field carries a lowercase normalizer, so the query side
    // must lowercase too. This pair replaces ES's per-term case_insensitive flag;
    // breaking the pair matches nothing at all.
    filter.push({ in: { path: 'brand', value: brands.map((b) => b.toLowerCase()) } });
  }

  if ((minPrice || maxPrice) && !excludePrice) {
    const range = { path: 'price' };
    if (minPrice) range.gte = Number(minPrice);
    if (maxPrice) range.lte = Number(maxPrice);
    filter.push({ range });
  }

  if ((inStock === 'true' || inStock === true) && !excludeAvailability) {
    // "In stock only" means actually on hand — excludes out AND backorder.
    // The list is imported, not written here: the MongoDB fallback excluded only
    // 'out', so the two engines answered the same URL differently. One constant,
    // derived from isPurchasable(), makes that drift impossible.
    mustNot.push({ in: { path: 'stock', value: [...NON_PURCHASABLE_STOCK] } });
  }

  const ratings = excludeRating ? [] : normalizeList(rating).map(Number).filter((r) => !Number.isNaN(r));
  if (ratings.length > 0) {
    filter.push({ range: { path: 'averageRating', gte: Math.max(...ratings) } });
  }

  return { filter, mustNot };
}

/** Accept a value, an array, or a comma-separated list — as every filter param may arrive. */
export function normalizeList(value) {
  if (value === undefined || value === null || value === '') return [];
  return (Array.isArray(value) ? value : String(value).split(','))
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
}

/**
 * Assemble the complete $search stage.
 *
 * Note there is no `match_all` branch. Atlas requires a compound to carry at
 * least one clause, and the isActive filter is always present on a public query,
 * so a query-less browse is naturally "all active products" with a constant
 * score — which is what match_all meant.
 */
export function buildSearchStage(params, resolved = {}, { relaxLevel = 0, capabilities = EMPTY_CAPABILITIES, exclude = {} } = {}) {
  const { tokens = [], cleanedQuery = null } = resolved;

  const recall = buildRecall({
    tokens,
    categoryIds: resolved.queryCategoryIds || [],
    vehicleIds: resolved.queryVehicleIds || [],
    tokenVehicleIds: resolved.tokenVehicleIds || [],
    vehicleTokens: resolved.vehicleTokens || [],
    synonymCategoryIds: resolved.synonymCategoryIds || [],
    relaxLevel,
    synonymsAvailable: capabilities.synonyms,
    alternatives: resolved.alternatives || [],
    typedText: resolved.typedText || null,
  });
  const { filter, mustNot } = buildFilters(params, resolved, exclude);

  const compound = { filter };
  if (recall.length > 0) {
    compound.must = [{ compound: { should: recall, minimumShouldMatch: 1 } }];
  }
  // Ranking sees BOTH vehicle sets at every rung. That is what makes the recall
  // demotion above safe rather than lossy: a vehicle word inside a longer query
  // stops widening the result set but still lifts the products that actually fit.
  const rankingShould = buildRankingShould({
    cleanedQuery,
    vehicleIds: uniqueIds([...(resolved.queryVehicleIds || []), ...(resolved.tokenVehicleIds || [])]),
    capabilities,
  });
  if (rankingShould.length > 0) compound.should = rankingShould;
  if (mustNot.length > 0) compound.mustNot = mustNot;

  const stage = {
    index: ATLAS_SEARCH_INDEX_NAME,
    compound,
  };

  // Sorting. With query text and no explicit sort, rank by relevance — which for
  // Atlas means omitting `sort` entirely rather than naming a _score field.
  const sortBy = params.sortBy || 'createdAt';
  // Relevance is now expressible directly. It was previously inferred from
  // "sortBy is createdAt AND there is query text", so the UI could neither request
  // it nor return to it after the shopper picked another sort. `sortBy=relevance`
  // without query text is meaningless (every document scores the same), so it
  // falls back to recency rather than producing an arbitrary order.
  const isRelevance = Boolean(cleanedQuery)
    && (sortBy === 'relevance' || sortBy === 'createdAt');

  // `salesScore` is gated the same way the stockRank sort key is: sorting on a
  // field the live index does not map is rejected with "salesScore is not indexed
  // as sortable", and searchService turns that into a silent full-collection Mongo
  // scan. A shopper choosing "Best Selling" before the index redeploy must not be
  // able to trigger that, so the request degrades to recency until the field lands.
  const requested = sortBy === 'relevance' ? 'createdAt' : sortBy;
  const effectiveSort = requested === 'salesScore' && !capabilities.salesScore
    ? 'createdAt'
    : requested;
  if (!isRelevance) {
    // `stockRank` leads every explicit sort. Setting `sort` makes Atlas rank by the
    // sort keys ALONE and ignore relevance score, so the availability boost in
    // buildRankingShould — which is what demotes out-of-stock on a relevance query —
    // contributes nothing here. Without this key, every browse page, every "Newest"
    // and every "Price: low to high" ranked unbuyable products exactly as highly as
    // buyable ones.
    //
    // It must be `stockRank`, never `stock`: the enum sorts alphabetically as
    // backorder < in < low < out, so sorting on the string promotes precisely what
    // it was meant to sink. The MongoDB fallback had that bug for real.
    // Gated: Atlas answers "stockRank is not indexed as sortable" when the field is
    // absent, which the fallback then hides behind a full Mongo scan. Falls back to
    // the requested sort alone until the index redeploy lands.
    stage.sort = capabilities.stockRank
      ? { stockRank: 1, [effectiveSort]: params.order === 'asc' ? 1 : -1 }
      : { [effectiveSort]: params.order === 'asc' ? 1 : -1 };
  }

  return stage;
}

/**
 * Bucket boundaries for the price and rating facets, kept in the ES response
 * shape ({from, to, count}) so the storefront sidebar needs no change. Expressed
 * as an ordered table rather than a $bucket stage so the mapping from boundary to
 * emitted label is visible and unit-testable.
 */
// ⚠ RETAINED ONLY for the legacy `facets.priceRanges` field in searchProducts'
// response shape. These boundaries are in the WRONG CURRENCY: they are USD-scale
// (<50 / 50-100 / 100-200 / 200-500 / 500+) against a catalogue priced
// ₹1,450-₹814,200. Verified on prod: ALL 931 products fall in the single `500+`
// bucket and the other four are empty, so the facet carries exactly zero
// information. No client reads it — the storefront sidebar calls /products/facets,
// which now returns the data-derived histogram below instead.
//
// Kept rather than deleted so the response shape does not change under any
// consumer we have not found; B6 removes the branch that computes it.
const PRICE_BUCKETS = [
  { key: 'p0', to: 50 },
  { key: 'p1', from: 50, to: 100 },
  { key: 'p2', from: 100, to: 200 },
  { key: 'p3', from: 200, to: 500 },
  { key: 'p4', from: 500 },
];

/**
 * Build histogram bucket boundaries from the ACTUAL price range of a result set.
 *
 * Replaces the hardcoded PRICE_BUCKETS above, which were calibrated for a currency
 * this store does not use. Two properties matter:
 *
 *  1. The boundaries come from the data, so the slider and the chart can never
 *     again disagree with the catalogue. The UI previously hardcoded a ₹100,000
 *     maximum against a real maximum of ₹814,200, putting 176 products (19%)
 *     beyond reach of the price filter entirely.
 *
 *  2. Linear buckets over the full range would be useless here. Prices are
 *     heavily right-skewed (mean ₹62,611, max ₹814,200), so ~95% of products
 *     would land in the first bar and the chart would read as a single spike.
 *     Bucketing over [min, p95] with ONE overflow bucket for the tail keeps the
 *     visible distribution informative while still representing the expensive
 *     items honestly.
 *
 * Pure, so the boundary maths is unit-testable without a cluster.
 *
 * @param {number} min   lowest price in the result set
 * @param {number} max   highest price in the result set
 * @param {number} p95   95th-percentile price (falls back to max when unknown)
 * @param {number} count number of buckets before the overflow bucket
 * @returns {Array<{from: number, to: number|null}>} ordered, contiguous boundaries
 */
export function buildPriceHistogramBounds(min, max, p95, count = 20) {
  const lo = Number.isFinite(min) ? Math.max(0, Math.floor(min)) : 0;
  const hi = Number.isFinite(max) ? Math.ceil(max) : 0;
  if (hi <= lo) return lo === 0 && hi === 0 ? [] : [{ from: lo, to: null }];

  // The tail cut. Guard both directions: an unknown or nonsensical p95 falls back
  // to the full range rather than producing inverted buckets.
  const cut = Number.isFinite(p95) && p95 > lo && p95 < hi ? Math.ceil(p95) : hi;
  const width = (cut - lo) / count;
  if (!(width > 0)) return [{ from: lo, to: null }];

  const bounds = [];
  for (let i = 0; i < count; i += 1) {
    bounds.push({ from: Math.round(lo + i * width), to: Math.round(lo + (i + 1) * width) });
  }
  // Overflow bucket: `to: null` means "and above", so the most expensive product
  // is always representable and the slider's upper bound is always reachable.
  if (cut < hi) bounds.push({ from: Math.round(cut), to: null });
  return bounds;
}

const RATING_BUCKETS = [
  { key: 'r4', from: 4 },
  { key: 'r3', from: 3, to: 4 },
  { key: 'r2', from: 2, to: 3 },
  { key: 'r1', from: 1, to: 2 },
  { key: 'r0', to: 1 },
];

/**
 * $switch evaluates branches IN ORDER and takes the first match, so every branch
 * must be tested smallest-boundary-first regardless of how the table above reads.
 * RATING_BUCKETS is declared best-first (4+ at the top, as the sidebar shows it);
 * without this sort, the first branch tested would be `$lt 4` and a 0.5-star
 * product would be counted in the 3–4 bucket. Sorting here means the display
 * order of the tables stays free to change without silently corrupting counts.
 */
function bucketSwitch(field, buckets) {
  const bounded = buckets
    .filter((b) => b.to !== undefined)
    .sort((a, b) => a.to - b.to);

  return {
    $switch: {
      branches: bounded.map((b) => ({ case: { $lt: [field, b.to] }, then: b.key })),
      // The one open-ended bucket (no `to`) catches everything above the last
      // boundary — ES's `{from: 500}` / `{from: 4}` tail.
      default: buckets.find((b) => b.to === undefined).key,
    },
  };
}

export { PRICE_BUCKETS, RATING_BUCKETS, bucketSwitch };

/**
 * Vehicle name → ObjectId index.
 *
 * The storefront filters by make/model NAME ("Toyota", "Hilux") but products
 * reference Vehicle documents by id, so every vehicle-flavoured query needs this
 * translation. Elasticsearch avoided it by denormalizing the names into the
 * product document at index time — which is precisely the copied-out state this
 * migration removes, so the translation moves to query time instead.
 *
 * Cached because it is consulted on most searches and the collection is tiny and
 * near-static (a few hundred rows). The TTL bounds how long a newly added vehicle
 * stays invisible to search; it does not affect correctness of anything already
 * indexed.
 */
const VEHICLE_INDEX_TTL_MS = 5 * 60 * 1000;
const vehicleIndexCache = { value: null, builtAt: 0 };

export function __resetVehicleIndexCache() {
  vehicleIndexCache.value = null;
  vehicleIndexCache.builtAt = 0;
}

async function getVehicleIndex() {
  const now = Date.now();
  if (vehicleIndexCache.value && now - vehicleIndexCache.builtAt < VEHICLE_INDEX_TTL_MS) {
    return vehicleIndexCache.value;
  }

  const vehicles = await Vehicle.find({ isActive: true })
    .select('_id make model')
    .lean();

  const byMake = new Map();
  const byModel = new Map();
  const byAny = new Map();
  // One-word names with their punctuation removed: "d-max" → "dmax". Lets "d max",
  // "d-max" and "dmax" all name the car.
  const byJoined = new Map();
  const push = (map, key, id) => {
    if (!key) return;
    const k = String(key).toLowerCase().trim();
    if (!k) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(id);
  };

  for (const v of vehicles) {
    push(byMake, v.make, v._id);
    push(byModel, v.model, v._id);
    push(byAny, v.make, v._id);
    push(byAny, v.model, v._id);
    for (const name of [v.make, v.model]) {
      if (name && !/\s/.test(String(name).trim())) push(byJoined, String(name).replace(/[^\p{L}\p{N}]/gu, ''), v._id);
    }
  }

  vehicleIndexCache.value = { byMake, byModel, byAny, byJoined };
  vehicleIndexCache.builtAt = now;
  return vehicleIndexCache.value;
}

/** Deduplicate ObjectIds by string value — the same vehicle can be hit by both make and model. */
function uniqueIds(ids) {
  const seen = new Map();
  for (const id of ids) seen.set(String(id), id);
  return Array.from(seen.values());
}

/**
 * Resolve the explicit vehicle FILTER params to ObjectIds.
 *
 * `vehicleType` is the legacy param name and `vehicleMake` is what the storefront
 * sidebar actually sends. Both mean the same thing and both must filter, or the
 * sidebar's selection is silently dropped and the whole catalogue comes back as
 * though nothing were selected — a bug this codebase has already shipped once.
 *
 * Returns null when no vehicle filter was requested. Returns an EMPTY ARRAY when
 * one was requested but names nothing known; buildFilters turns that into a
 * match-nothing clause rather than treating it as "no filter".
 */
async function resolveVehicleFilter({ vehicle, vehicleMake, vehicleType, vehicleModel }) {
  // Explicit ids win over make/model, mirroring buildBaseQuery's `if (vehicle) …
  // else if (vehicleMake || vehicleModel)`. Atlas ignored `?vehicle=` entirely
  // until 2026-09-16 — this function never looked at it — so the two engines
  // answered that URL differently: MongoDB filtered by fitment, Atlas returned the
  // whole catalogue. Nothing in the storefront sends it today, which is exactly why
  // it went unnoticed and why it was worth closing before something does.
  const explicit = normalizeList(vehicle);
  if (explicit.length > 0) return uniqueIds(explicit.map(toObjectId).filter(Boolean));

  const makes = normalizeList(vehicleMake || vehicleType);
  const models = normalizeList(vehicleModel);
  if (makes.length === 0 && models.length === 0) return null;

  const { byMake, byModel } = await getVehicleIndex();
  const dimensions = [];
  if (makes.length > 0) {
    dimensions.push(makes.flatMap((m) => byMake.get(m.toLowerCase()) || []));
  }
  if (models.length > 0) {
    dimensions.push(models.flatMap((m) => byModel.get(m.toLowerCase()) || []));
  }

  // Make AND model together must narrow, not widen — selecting Toyota + Hilux
  // means vehicles that are both, so the dimensions intersect.
  const intersected = dimensions.reduce((acc, cur) => {
    if (acc === null) return cur;
    const curSet = new Set(cur.map(String));
    return acc.filter((id) => curSet.has(String(id)));
  }, null);

  return uniqueIds(intersected || []);
}

/**
 * Resolve free-text query terms to category and vehicle ObjectIds, so the recall
 * lanes can match on references instead of on denormalized name strings.
 */
async function resolveQueryEntities(cleanedQuery, tokens) {
  const result = {
    queryCategoryIds: [],
    queryVehicleIds: [],
    tokenVehicleIds: [],
    vehicleTokens: [],
    synonymCategoryIds: [],
    synonymTerms: [],
  };
  if (!cleanedQuery) return result;

  if (!categoryMappingService.initialized) await categoryMappingService.initialize();

  // Whole-query category match, subtree-expanded. ES matched `categories.name`
  // with operator:'and' against the whole query, so a broad "brakes" returns the
  // Brakes members; the subtree expansion additionally makes a hub query return
  // its descendants, which ES could not do at all (it had no notion of hierarchy
  // and had to be handed a flat slug list from the caller).
  const direct = categoryMappingService.findCategory(cleanedQuery);
  if (direct) {
    const ids = await categoryMappingService.getAllCategoryIdsIncludingChildren(direct._id.toString());
    result.queryCategoryIds = ids.map(toObjectId).filter(Boolean);
  }

  // Vehicle resolution, split by HOW the vehicle was named — because the two
  // cases mean different things and must not be treated alike.
  //
  //  • Whole-query match ("bmw", "land cruiser"): the shopper asked for the
  //    vehicle itself. Finding parts that fit it — including universal parts that
  //    never say "BMW" in their name — is exactly right. Stays a recall lane.
  //
  //  • Per-token match inside a longer query ("bmw steering wheel"): the vehicle
  //    word is a NARROWING term, not the request. Treating it as recall is what
  //    put a gear knob, a roof spoiler and a body kit in the results for "bmw
  //    steering wheel" — all three carry the BMW X5 fitment id and none carries
  //    the word "steering" or "wheel" anywhere. They entered on the vehicle lane
  //    alone, bypassing the token requirement entirely, so no amount of
  //    tightening minimumShouldMatch could have excluded them.
  //
  //    These become a ranking BOOST (buildRankingShould) at the narrow rungs:
  //    BMW-fitted steering wheels rank above other steering wheels, but a BMW
  //    gear knob can no longer arrive as a steering wheel. They are restored to
  //    recall at the last rung, where widening is the whole point.
  //
  // Single-token queries are unaffected by the split: the whole query IS the
  // token, so the phrase match already covers it and the token set dedupes away.
  const { byAny, byJoined } = await getVehicleIndex();
  const phrase = cleanedQuery.toLowerCase();
  const phraseVehicleIds = [...(byAny.get(phrase) || byJoined.get(phrase.replace(/[^\p{L}\p{N}]/gu, '')) || [])];
  const perTokenVehicleIds = [];
  const vehicleTokens = [];
  for (const token of tokens) {
    const ids = byAny.get(token.toLowerCase());
    if (!ids || ids.length === 0) continue;
    perTokenVehicleIds.push(...ids);
    // Recorded so buildRecall knows which tokens the FITMENT clause already
    // accounts for, and can require the remaining ones as text. Without this the
    // vehicle word would have to match as text too, and "bmw steering wheel"
    // would exclude a BMW-fitted steering wheel whose name omits "BMW" — the
    // exact product the constrained lane exists to keep.
    vehicleTokens.push(token);
  }
  // A model name typed in pieces inside a longer search: "xuv 700 side step".
  for (let i = 0; i < tokens.length; i += 1) {
    for (let n = 1; n <= 3 && i + n <= tokens.length; n += 1) {
      const span = tokens.slice(i, i + n);
      const ids = byJoined.get(span.join('').toLowerCase());
      if (!ids || span.every((t) => vehicleTokens.includes(t))) continue;
      perTokenVehicleIds.push(...ids);
      vehicleTokens.push(...span);
    }
  }
  result.queryVehicleIds = uniqueIds(phraseVehicleIds);
  const alreadyRecalled = new Set(result.queryVehicleIds.map(String));
  result.tokenVehicleIds = uniqueIds(perTokenVehicleIds).filter((id) => !alreadyRecalled.has(String(id)));
  result.vehicleTokens = vehicleTokens;

  // Synonyms broaden ONLY single-token, category-style queries. For a specific
  // multi-word query they are the bug: expanding "spoiler" pulled in every bumper
  // and returned 151 results, so literal intent has to win there.
  if (tokens.length <= 1) {
    const synonyms = expandSynonyms(cleanedQuery).slice(1); // drop the literal
    result.synonymTerms = synonyms;
    const synonymIds = [];
    for (const synonym of synonyms) {
      const cat = categoryMappingService.findCategory(synonym);
      if (!cat) continue;
      const ids = await categoryMappingService.getAllCategoryIdsIncludingChildren(cat._id.toString());
      synonymIds.push(...ids.map(toObjectId).filter(Boolean));
    }
    result.synonymCategoryIds = uniqueIds(synonymIds);
  }

  return result;
}

function toObjectId(id) {
  if (id instanceof mongoose.Types.ObjectId) return id;
  return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
}

/**
 * Which index-dependent query features are safe to use RIGHT NOW.
 *
 * Three features added on 2026-09-01 each reference something the index must
 * declare, and Atlas REJECTS the whole query when it does not — verified against
 * the live cluster:
 *
 *   sort on stockRank    → "stockRank is not indexed as sortable"
 *   salesScore scoring   → "path expression for function score requires path
 *                           \"salesScore\" to be indexed as numeric"
 *   synonyms lane        → "unknown synonym mapping name \"productSynonyms\""
 *
 * A rejected query is NOT a visible failure: searchService catches engine errors
 * and serves the MongoDB fallback, so the storefront looks completely normal while
 * every single search runs a full-collection scan. That is the exact shape of the
 * Atlas query-targeting alert this codebase has already been burned by twice.
 *
 * Reading the LIVE definition and gating on it removes the deploy-ordering hazard
 * instead of documenting it: the code is safe to ship before the index redeploy,
 * and each feature switches itself on within one readiness-cache TTL of its field
 * appearing. Order of deploy stops mattering, which is the only version of this
 * that survives contact with a real release process.
 */
const EMPTY_CAPABILITIES = Object.freeze({ stockRank: false, salesScore: false, synonyms: false });

function readCapabilities(index) {
  const fields = index?.latestDefinition?.mappings?.fields || {};
  const synonyms = (index?.latestDefinition?.synonyms || []);
  return Object.freeze({
    stockRank: Object.prototype.hasOwnProperty.call(fields, 'stockRank'),
    salesScore: Object.prototype.hasOwnProperty.call(fields, 'salesScore'),
    synonyms: synonyms.some((m) => m?.name === ATLAS_SYNONYM_MAPPING_NAME),
  });
}

/** Redis key for one day's search-term counters. */
function analyticsKey(date = new Date()) {
  return `search:analytics:${date.toISOString().slice(0, 10)}`;
}

/**
 * Redis key for one day's ZERO-RESULT search terms.
 *
 * Kept in its own sorted set rather than as a flag on the main one because the two
 * answer different questions and are read independently: "what do people search
 * for" ranks demand, "what do people search for and find nothing" is a direct
 * merchandising worklist — the single most actionable search report in retail. It
 * tells you what to stock, what to alias, and what to rename.
 */
function zeroResultKey(date = new Date()) {
  return `search:zero:${date.toISOString().slice(0, 10)}`;
}

/** Retention for both analytics sets. Refreshed on write, so no sweeper job. */
const ANALYTICS_TTL_SECONDS = 90 * 24 * 60 * 60;

/*
  How long a readiness answer stands before the background probe re-checks it.

  listSearchIndexes is the single most expensive thing this app asks of the
  cluster: Atlas Query Insights (2026-12-13) put it at 768 ms a call and 44.8
  minutes of execution time a day — ~70% of all recorded query time, and most of
  the "slow queries" count — because each replica re-checked every 30 s. A READY
  index only stops being READY when someone redeploys its definition or Atlas
  restarts mongot, and a failing $search already re-checks at once through
  invalidateReadiness() (searchService calls it when the engine errors). So a
  READY answer is trusted for 5 minutes; anything else is re-checked every 30 s,
  so a recovering index is picked up as quickly as before.
*/
const READY_RECHECK_MS = Number(process.env.ATLAS_SEARCH_READY_RECHECK_MS) || 5 * 60_000;
const NOT_READY_RECHECK_MS = 30_000;

/** How many popular products an empty search offers: one desktop row, two on a phone. */
const SUGGESTED_PRODUCTS = 4;

class AtlasSearchService {
  constructor() {
    // Unlike Elasticsearch there is no separate cluster to reach, no credentials
    // and no circuit breaker: the search index lives on the MongoDB connection
    // this process already holds and already monitors. The only thing that can be
    // "down" independently is the index itself — absent, still building, or
    // failed — which is what the readiness probe below checks.
    this.indexName = ATLAS_SEARCH_INDEX_NAME;
    this.readiness = { ready: false, status: null, capabilities: EMPTY_CAPABILITIES, lastChecked: null, cacheTimeout: 30000 };
    this.indexPopulation = { count: null, lastChecked: null, cacheTimeout: 60000 };
    this.readinessProbe = null;
  }

  __resetReadiness() {
    this.readiness = { ready: false, status: null, capabilities: EMPTY_CAPABILITIES, lastChecked: null, cacheTimeout: 30000 };
    this.indexPopulation = { count: null, lastChecked: null, cacheTimeout: 60000 };
    this.readinessProbe = null;
  }

  /**
   * Is the search index queryable?
   *
   * A search index that exists but is still building answers queries with ZERO
   * hits rather than an error — the same trap as a missing Elasticsearch index,
   * and the reason searchService distinguishes "no results" from "no index" at
   * all. So readiness is resolved from the index STATUS, not from whether a query
   * threw. Anything other than READY reports unavailable, which routes searches
   * to the MongoDB fallback: expensive, but correct.
   *
   * The probe is OFF the request path once we have any answer. listSearchIndexes
   * is slow on Atlas — measured on production 2026-11-28 at 290–945 ms, against
   * 55 ms for a ping or a countDocuments — and it used to run inline every 30 s,
   * so the first catalogue cache-miss after each expiry (plus every request
   * arriving while it was in flight, each firing its own probe) waited ~0.95 s:
   * ~17% of GET /products in a tight 900–1000 ms band. Now an expired answer is
   * served as-is while ONE background probe refreshes it (stale-while-revalidate,
   * single-flight). Only the very first call in a process waits. The cost is that
   * a status change is noticed one probe (~1 s) later than before, on top of the
   * existing 30 s window.
   */
  async isConnected() {
    if (mongoose.connection?.readyState !== 1) return false;

    const now = Date.now();
    if (this.readiness.lastChecked && now - this.readiness.lastChecked < this.recheckAfterMs()) {
      return this.readiness.ready;
    }

    if (this.readiness.lastChecked) {
      // probeReadiness never rejects (it catches everything), so nothing leaks.
      this.refreshReadiness();
      return this.readiness.ready;
    }
    return this.refreshReadiness();
  }

  /** A READY answer stands for READY_RECHECK_MS; anything else for NOT_READY_RECHECK_MS. */
  recheckAfterMs() {
    return this.readiness.ready ? READY_RECHECK_MS : NOT_READY_RECHECK_MS;
  }

  /**
   * A $search just failed: re-check readiness on the next call instead of trusting
   * a READY answer for up to five minutes. Throttled to one probe per 30 s, so an
   * error on every request cannot turn into a listSearchIndexes per request.
   */
  invalidateReadiness(now = Date.now()) {
    const { lastChecked } = this.readiness;
    if (lastChecked && now - lastChecked >= NOT_READY_RECHECK_MS) {
      this.readiness = { ...this.readiness, lastChecked: 1 };
    }
  }

  /** Single-flight: concurrent callers share one in-flight probe. */
  refreshReadiness() {
    if (!this.readinessProbe) {
      this.readinessProbe = this.probeReadiness().finally(() => {
        this.readinessProbe = null;
      });
    }
    return this.readinessProbe;
  }

  async probeReadiness() {
    const now = Date.now();
    try {
      const indexes = await Product.collection.listSearchIndexes(this.indexName).toArray();
      const index = indexes.find((i) => i.name === this.indexName);
      const status = index?.status ?? 'MISSING';
      const ready = status === 'READY';
      const capabilities = readCapabilities(index);

      if (this.readiness.lastChecked !== null && ready !== this.readiness.ready) {
        console[ready ? 'log' : 'error'](
          ready
            ? '✓ Atlas Search index is READY; search is back on the index'
            : `[AtlasSearch] Index "${this.indexName}" is ${status} — every public search is now ` +
              'falling back to a full MongoDB scan. Expect elevated Atlas query targeting.'
        );
      }

      this.readiness = { ...this.readiness, ready, status, capabilities, lastChecked: now };
      return ready;
    } catch (_error) {
      // listSearchIndexes is unsupported on a non-Atlas deployment (a local
      // mongod, or CI's in-memory server). That is not an error condition — it
      // is "this deployment has no Atlas Search", which must resolve to the
      // MongoDB fallback quietly rather than logging on every request.
      this.readiness = { ...this.readiness, ready: false, status: 'UNSUPPORTED', capabilities: EMPTY_CAPABILITIES, lastChecked: now };
      return false;
    }
  }

  /**
   * How many documents the index can actually serve.
   *
   * searchService uses this to decide whether a zero-hit answer is trustworthy:
   * a populated index returning nothing means "we genuinely don't stock this",
   * while an empty or unknown one means the index is broken and MongoDB must be
   * consulted. `null` (unknown) therefore has to fail TOWARDS the expensive scan
   * rather than towards showing an empty catalogue.
   *
   * With Atlas the index mirrors the collection, so the count is the number of
   * active products. Cached, because it would otherwise add a round trip to every
   * empty search.
   */
  async getIndexedDocumentCount({ force = false } = {}) {
    const now = Date.now();
    if (
      !force &&
      this.indexPopulation.lastChecked &&
      now - this.indexPopulation.lastChecked < this.indexPopulation.cacheTimeout
    ) {
      return this.indexPopulation.count;
    }

    if (!(await this.isConnected())) {
      this.indexPopulation = { ...this.indexPopulation, count: null, lastChecked: now };
      return null;
    }

    try {
      // Bounded by the isActive index; this is a count over a ~1k-document
      // collection behind a 60s cache, not a scan on the request path.
      const count = await Product.countDocuments({ isActive: true });
      this.indexPopulation = { ...this.indexPopulation, count, lastChecked: now };
      return count;
    } catch (error) {
      console.error('[AtlasSearch] Failed to read indexed document count:', error.message);
      this.indexPopulation = { ...this.indexPopulation, count: null, lastChecked: now };
      return null;
    }
  }

  /**
   * Is the synonym mapping actually deployed on the live index?
   *
   * Piggybacks the readiness probe's cached listSearchIndexes call, so this costs
   * nothing extra on the request path. Fails CLOSED: any uncertainty means the
   * synonym lane is omitted and the search still works, rather than the query being
   * rejected and every search collapsing to a MongoDB scan.
   */
  async getIndexCapabilities() {
    await this.isConnected();
    return this.readiness.capabilities || EMPTY_CAPABILITIES;
  }

  /** Back-compat shim for callers that only care about synonyms. */
  async hasSynonymMapping() {
    return (await this.getIndexCapabilities()).synonyms;
  }

  /** Clamp and clean free-text input. Shared helper so every engine accepts the same queries. */
  sanitizeQuery(input, maxLength = 200) {
    return sanitizeQuery(input, maxLength);
  }

  /**
   * Everything a $search stage needs, resolved from the raw request params.
   *
   * ⚠ THE RESULTS GRID AND THE FILTER SIDEBAR MUST BOTH CALL THIS. That is the
   * whole reason it exists as a method rather than four lines inlined in
   * searchProducts, which is what it was until 2026-09-16.
   *
   * getFacets used to be handed a hand-built `resolved` by its caller —
   * `{ categoryIds, vehicleFilterIds: null }`, with no `tokens` and no
   * `cleanedQuery`. buildSearchStage treats an empty token list as "no text to
   * match on" and builds no recall lanes at all, so the sidebar counted every
   * active product on every search: `winch` returned 42 results beside a panel
   * reading "930 products", offering Auxbeam (44) — a lighting brand with zero
   * winches, whose filter chip led to an empty grid. `vehicleFilterIds: null`
   * did the same to the ?vehicle= filter.
   *
   * Nothing about that was a typo; it was a caller assembling a structure by hand
   * and omitting two fields. One resolver removes the opportunity: a caller can no
   * longer forget a field it never had to supply.
   *
   * @param {object} params  request query, incl. `categoryIds` pre-resolved by
   *                         SearchService.resolveCategorySubtree
   * @returns {{tokens: string[], cleanedQuery: string|null, resolved: object}}
   */
  async resolveSearchContext(params) {
    const rawQuery = resolveSearchTerm(params) || null;
    const safeQ = rawQuery ? this.sanitizeQuery(rawQuery) : null;
    // Settles joined words, split words and typos. Here, and not in searchProducts,
    // so the grid, the sidebar and every later page read the search identically.
    const { tokens, alternatives, typed, corrected } = safeQ
      ? rewriteSearch(safeQ, await getSearchVocabulary())
      : { tokens: [], alternatives: [], typed: null, corrected: null };
    // No usable token means the term was only punctuation, so it filters nothing.
    const cleanedQuery = tokens.length ? tokens.join(' ') : null;

    const entities = await resolveQueryEntities(cleanedQuery, tokens);
    const vehicleFilterIds = await resolveVehicleFilter(params);

    // `categoryIds` is the subtree-expanded ObjectId list resolved ONCE by
    // SearchService.resolveCategorySubtree and handed to both engines. Using the
    // ids (not the slugs Elasticsearch needed) is what makes this filter and the
    // MongoDB filter structurally incapable of disagreeing.
    const categoryIds = (params.categoryIds || []).map(toObjectId).filter(Boolean);

    return {
      tokens,
      cleanedQuery,
      // What the search was read as, when that differs from what was typed.
      correctedQuery: corrected ? { original: safeQ, corrected } : null,
      // A part number we do not have must say so, not list other part numbers.
      exactOnly: Boolean(safeQ) && isPartNumber(safeQ),
      resolved: { ...entities, tokens, alternatives, typedText: typed, cleanedQuery, categoryIds, vehicleFilterIds },
    };
  }

  async searchProducts(params) {
    const { page = 1, limit = 20 } = params;
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.max(1, Number(limit) || 20);

    const { tokens, cleanedQuery, resolved, correctedQuery, exactOnly } = await this.resolveSearchContext(params);

    // Two aggregations rather than one $facet over everything. The facet branches
    // need every matching document, but only `limit` of them are ever rendered —
    // running them together would drag full product documents (descriptions
    // included) through an in-memory $facet. Splitting lets the products pipeline
    // page first and the facet pipeline project down to five thin fields.
    //
    // Measured, not assumed: combining them is 12% faster today and was rejected
    // for the memory cliff it introduces. See buildFacetPipeline for the numbers.
    //
    // `$skip` is offset pagination, which the house rules otherwise forbid on a
    // growing collection. Kept deliberately: it is what the Elasticsearch path
    // did (`from`/`size`), so the migration preserved behaviour rather than
    // smuggling a frontend-contract change into it. Measured cost of the offset
    // at 931 products: page 1 = 67 ms, page 46 (`$skip 900`) = 116 ms. Real but
    // small, and page 46 is effectively never requested. Atlas supports
    // `searchAfter`, so the keyset rewrite is available and cheap to do — it just
    // is not earned by these numbers, and it changes the API's paging contract.
    // Resolved once per search, from the 30s-cached readiness probe — not per pass,
    // and not a fresh round trip.
    const capabilities = await this.getIndexCapabilities();

    const execute = async (relaxLevel) => {
      const searchStage = buildSearchStage(params, resolved, { relaxLevel, capabilities });
      const [productDocs, facetDocs] = await Promise.all([
        Product.collection
          .aggregate([
            { $search: searchStage },
            { $addFields: { _score: { $meta: 'searchScore' } } },
            { $skip: (pageNum - 1) * limitNum },
            { $limit: limitNum },
          ])
          .toArray(),
        Product.collection.aggregate(this.buildFacetPipeline(searchStage)).toArray(),
      ]);
      const facets = facetDocs[0] || {};
      return { productDocs, facetResult: facets, total: facets.total?.[0]?.value ?? 0 };
    };

    // ── Zero-result recovery ─────────────────────────────────────────────────
    //
    // Climb the relaxation ladder, stopping at the FIRST rung that returns
    // anything: every token → 70% → any one token. Two things make the extra
    // round trips worth it:
    //
    //  1. It is what shoppers expect. A multi-word query that names a real intent
    //     but matches no single product would otherwise return an empty grid;
    //     every large storefront degrades to related results with a "no exact
    //     matches" note instead.
    //  2. It REDUCES load. searchService treats a zero-hit answer as a possible
    //     index outage and re-asks MongoDB — a full-collection regex scan plus an
    //     unbounded countDocuments. Recovering here means that path never fires
    //     for a query that simply needed widening.
    //
    // Cost is bounded and paid only by queries that would otherwise be empty: a
    // rung runs solely because the one before it returned zero, relaxationLadder
    // skips rungs that would rebuild an identical query, and a search can never
    // exceed three passes. A 2-token query costs at most two; a 1-token query
    // always costs exactly one. MEASURED on 90 days of prod analytics: 2.9% of
    // searches return zero, and only 7 searches in that whole window were both
    // 3+ tokens AND empty — i.e. the 3-pass worst case is ~0.3% of traffic.
    //
    // ⚠ The trigger is `total === 0`, deliberately, NOT a "too few results"
    // threshold. Advancing on thin-but-nonempty results was considered and
    // REJECTED — don't re-litigate without new evidence:
    //
    //  • It re-creates the bug this work exists to fix. If rung 0 returns 2 exact
    //    matches and rung 1 would return 40 loose ones, replacing 2 with 40 is
    //    precisely the "38 results for bmw steering wheel" complaint, just with
    //    an extra query paid for the privilege.
    //  • The failure it guards against is real but has a different root cause.
    //    Every field analyses with `lucene.standard` (no stemming) and fuzzyFor
    //    returns null under 5 characters, so "mat" cannot match "mats" — a thin
    //    rung-0 result can be an ARTIFACT rather than the truth. That is the
    //    ANALYZER's problem; papering over it in the ladder would widen every
    //    thin query, including the correctly thin ones.
    //  • Measured 2026-09-16, prod: it does not currently bite. Every top real
    //    3-token query resolves at rung 0 with a healthy, correctly-narrowed set
    //    ("hilux roll bar" 20, "hilux gr kit" 9, "hilux roof rails" 4), and
    //    singular/plural pairs return near-identical totals ("thar roxx
    //    grill(s)" 3/3, "hilux fender flare(s)" 7/7, "upper control arm(s)"
    //    7/8) because the SEO tag data carries both forms.
    //
    // If plural drift ever does bite, fix it in the index definition (a stemming
    // analyzer or a plural synonym mapping), not here.
    const ladder = exactOnly ? [0] : relaxationLadder(cleanedQuery ? tokens.length : 0);
    let relaxLevel = ladder[0];
    let { productDocs, facetResult, total } = await execute(relaxLevel);
    for (let i = 1; i < ladder.length && total === 0; i += 1) {
      relaxLevel = ladder[i];
      ({ productDocs, facetResult, total } = await execute(relaxLevel));
    }

    // Read with the raw driver, so the schema's `select: false` does not apply:
    // the Carkart trade price must be dropped by hand (this list is public and cached).
    const toProduct = ({ tradePricing: _secret, ...doc }) => {
      // Atlas returns the REAL MongoDB document, so `images` is authoritative
      // rather than a copy that may predate the field — the reason the
      // Elasticsearch path needed a primaryImage fallback here. Normalization is
      // still applied so the API shape is identical between engines.
      const images = normalizeImages(doc.images, doc.name);
      return { ...doc, images, _id: doc._id, _score: doc._score };
    };
    const products = productDocs.map(toProduct);

    // Did-you-mean, only when the relaxed retry ALSO found nothing. Running it any
    // earlier would spend a query on searches that are already answered, and
    // suggesting a correction for a query that worked reads as broken.
    const corrections = total === 0 && cleanedQuery
      ? await this.suggestCorrection(cleanedQuery)
      : [];

    // Nothing matched: offer popular products instead of an empty page. Returned
    // apart from `products` so no caller can mistake them for matches.
    const suggestedProducts = total === 0 && cleanedQuery && pageNum === 1
      ? (await this.getPopularProducts(params, resolved, capabilities)).map(toProduct)
      : [];

    const pages = Math.ceil(total / limitNum);
    return {
      products,
      corrections,
      correctedQuery: total > 0 ? correctedQuery : null,
      suggestedProducts,
      // `relaxed` tells the storefront to say "no exact matches for X — showing
      // related results" rather than presenting widened results as if they were
      // direct hits, which reads as a broken search.
      relaxed: relaxLevel > 0,
      relaxLevel,
      pagination: {
        total,
        pages,
        currentPage: pageNum,
        hasNext: pageNum < pages,
        hasPrev: pageNum > 1,
      },
      // DEPRECATED and intentionally empty of dimensions. The list response used to
      // carry five facet dimensions that no client read; the sidebar has always
      // called /products/facets, which now serves real disjunctive counts. The key
      // is retained so the response shape does not change under any consumer we
      // have not found — see buildFacetPipeline for the measurement.
      facets: this.shapeFacets(facetResult, total),
    };
  }

  /**
   * Best sellers to show beside "nothing matched". Keeps the shopper's own filters
   * (their car, their price range), so what is offered is still something they could
   * use. Best-effort: a failure leaves the plain empty page.
   */
  async getPopularProducts(params, { categoryIds, vehicleFilterIds }, capabilities) {
    try {
      const stage = buildSearchStage(
        { ...params, inStock: 'true', sortBy: 'salesScore', order: 'desc' },
        { categoryIds, vehicleFilterIds },
        { capabilities },
      );
      return await Product.collection.aggregate([{ $search: stage }, { $limit: SUGGESTED_PRODUCTS }]).toArray();
    } catch (error) {
      console.error('[AtlasSearch] Popular products failed:', error.message);
      return [];
    }
  }

  /**
   * Facet counts over the full matched set.
   *
   * Deliberately computed with the aggregation framework rather than Atlas's
   * $searchMeta facet collector. Two reasons: the category and vehicle facets
   * need ObjectId → name resolution that $searchMeta cannot do, and $searchMeta
   * would require the facet fields to carry stringFacet token types that only
   * exist to serve it.
   *
   * ── MEASURED 2026-08-31, prod cluster, 931 active products, median of 7 ──────
   *
   * The obvious suspects were both wrong, so the numbers are recorded here to
   * stop anyone (including a future me) re-litigating this from intuition:
   *
   *   bare $search + $count ............ 108.7 ms   ← irreducible floor
   *   this pipeline (2× $lookup) ....... 114.6 ms
   *   same pipeline, no $lookup ........ 111.4 ms   ← $lookup costs 3.2 ms (3%)
   *   one $search + $facet (combined) .. 113.2 ms   vs 128.0 ms for the current
   *                                                   two-query form (12% faster)
   *
   * So faceting is nearly free. ~95% of the cost is the $search execution itself
   * counting every match, which no arrangement of later stages avoids, and which
   * $searchMeta would still pay.
   *
   * The combined single-$search form IS 12% faster and was rejected anyway: with
   * one $search, $facet has to receive FULL product documents (the products
   * branch needs them), so every matched document — SEO-stuffed descriptions
   * included, ~37 MB today — streams through a stage with a 100 MB limit. That
   * buys 15 ms in exchange for a hard cliff a few times' catalogue growth away,
   * on a response that is already Redis-cached. Not a trade worth making.
   *
   * Revisit if the catalogue grows by an order of magnitude, or if the exact
   * total is ever droppable (Atlas `count: {type: 'lowerBound'}` is far cheaper,
   * but the storefront renders exact page counts).
   */
  /**
   * Facet counts for the filter sidebar, computed by the SAME engine that answers
   * the results grid.
   *
   * Before this, `/products` was served by Atlas while `/products/facets` ran
   * independent MongoDB aggregations — two engines, different text and stock
   * semantics, answering one screen. The sidebar counts and the grid could
   * therefore disagree about the same URL.
   *
   * ── Cost ─────────────────────────────────────────────────────────────────────
   *
   * Disjunctive counting needs the search re-run once per SELECTED dimension, with
   * that dimension's own filter lifted. What makes it affordable: only dimensions
   * the shopper has ACTUALLY selected need a pass. With nothing selected — every
   * first page view — one $search answers everything. Measured on prod: ~180 ms at
   * 0, 1 and 3 active filters alike, because the passes run in parallel.
   */
  async getFacets(params, overrides = {}) {
    const capabilities = await this.getIndexCapabilities();

    // Resolved HERE, by the same method the results grid uses, rather than accepted
    // from the caller. The caller used to hand-build this object and omitted the
    // query text, which is what made the sidebar count the whole catalogue. See
    // resolveSearchContext.
    //
    // `overrides` exists only for SearchService, which resolves the category
    // SUBTREE (its own concern, via resolveCategorySubtree) and passes the ids in.
    // It cannot be used to supply tokens: those come from params, always.
    const { tokens, cleanedQuery, resolved, exactOnly } =
      await this.resolveSearchContext({ ...params, ...overrides });

    const stageFor = (exclude, relaxLevel = 0) =>
      buildSearchStage(params, resolved, { capabilities, exclude, relaxLevel });

    // Which dimensions are actually filtered. Anything not listed is unaffected by
    // its own filter, so the base pass already counts it correctly.
    const selected = {
      brand: normalizeList(params.brand).length > 0,
      category: (resolved.categoryIds || []).length > 0,
      price: Boolean(params.minPrice || params.maxPrice),
      rating: normalizeList(params.rating).length > 0,
      vehicle: Array.isArray(resolved.vehicleFilterIds),
      availability: params.inStock === 'true' || params.inStock === true,
    };

    const run = (exclude, branches, relaxLevel = 0) =>
      Product.collection.aggregate([
        { $search: stageFor(exclude, relaxLevel) },
        // Project BEFORE $facet. Descriptions are long and SEO-stuffed; carrying
        // them into an in-memory $facet over the whole matched set is the one way
        // this pipeline becomes expensive.
        { $project: { brand: 1, categories: 1, compatibleVehicles: 1, price: 1, averageRating: 1, stock: 1 } },
        { $facet: branches },
      ]).toArray().then((r) => r[0] || {});

    const BRANCHES = {
      total: [{ $count: 'value' }],
      brands: [
        { $match: { brand: { $nin: [null, ''] } } },
        { $group: { _id: '$brand', count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 200 },
      ],
      // Distinct product IDS, not a raw count: rollUpCategoryCounts unions these up
      // the tree so a hub badge counts a multi-tagged product ONCE.
      categories: [
        { $unwind: '$categories' },
        { $group: { _id: '$categories', ids: { $addToSet: '$_id' } } },
      ],
      // Distinct product IDS, not a raw count — for the same reason as categories
      // directly above, and it was wrong here for months after being got right there.
      // A product fitting the BMW 5 Series, 3 Series and X5 holds three entries in
      // compatibleVehicles, and SearchService sums the per-vehicle counts up to the
      // make. So "BMW" read 59 beside a grid of 39, Toyota 284 beside 255. The make
      // roll-up has to union product ids, which means this branch must emit them.
      vehicles: [
        { $unwind: '$compatibleVehicles' },
        { $group: { _id: '$compatibleVehicles', ids: { $addToSet: '$_id' } } },
      ],
      priceStats: [
        { $match: { price: { $gt: 0 } } },
        { $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' }, prices: { $push: '$price' } } },
      ],
      ratings: [
        { $match: { averageRating: { $gt: 0 } } },
        { $group: { _id: null,
          r4: { $sum: { $cond: [{ $gte: ['$averageRating', 4] }, 1, 0] } },
          r3: { $sum: { $cond: [{ $gte: ['$averageRating', 3] }, 1, 0] } },
          r2: { $sum: { $cond: [{ $gte: ['$averageRating', 2] }, 1, 0] } },
          r1: { $sum: { $cond: [{ $gte: ['$averageRating', 1] }, 1, 0] } } } },
      ],
      availability: [{ $group: { _id: '$stock', count: { $sum: 1 } } }],
    };

    // ── Rung parity with the results grid ────────────────────────────────────
    //
    // searchProducts climbs a relaxation ladder when a pass finds nothing (every
    // token → 70% → any one token). If the sidebar always counted the STRICT set, a
    // relaxed search would show 40 products beside a panel reading "0" — the same
    // grid/sidebar disagreement as the 930 bug, just inverted.
    //
    // ⚠ EVERY PASS LADDERS ON ITS OWN COUNT. Inheriting the base pass's rung looks
    // equivalent and is not, because the base pass is evaluated with the excluded
    // dimension's filter STILL APPLIED. A zero there can be caused by the filter
    // rather than by recall — and then the widening is attributed to the wrong
    // thing. `?q=bmw steering wheel&brand=Auxbeam` has 7 matching products and no
    // Auxbeam among them, so the base counts 0 and ladders to rung 2; a brand pass
    // inheriting that rung would count brands over the any-one-token set and offer
    // "Bushranger (300)", while clicking it lands on a rung-0 grid of 12.
    //
    // Laddering each pass separately is also FREE in the common case: an exclusion
    // pass drops a filter, so its match set is a superset of the base's. Whenever
    // the base is non-empty every exclusion pass is non-empty at the same rung, and
    // no extra round trip happens. Widening only ever fires for a pass that would
    // otherwise have nothing to report.
    const ladder = exactOnly ? [0] : relaxationLadder(cleanedQuery ? tokens.length : 0);
    const totalOf = (result) => result.total?.[0]?.value ?? 0;

    const runLaddered = async (exclude, branches) => {
      // `total` is requested on every pass, including the single-dimension ones:
      // it is the emptiness signal the ladder needs, and without it `totalOf`
      // would read undefined as zero and widen every exclusion pass unconditionally.
      const withTotal = { total: BRANCHES.total, ...branches };
      let result = await run(exclude, withTotal, ladder[0]);
      for (let i = 1; i < ladder.length && totalOf(result) === 0; i += 1) {
        result = await run(exclude, withTotal, ladder[i]);
      }
      return result;
    };

    const base = await runLaddered({}, BRANCHES);

    const extraKeys = Object.keys(selected).filter((k) => selected[k]);
    const extras = Object.fromEntries(
      await Promise.all(
        extraKeys.map(async (key) => {
          const exclude = { [`exclude${key[0].toUpperCase()}${key.slice(1)}`]: true };
          const branch =
            key === 'brand' ? { brands: BRANCHES.brands }
            : key === 'category' ? { categories: BRANCHES.categories }
            : key === 'price' ? { priceStats: BRANCHES.priceStats }
            : key === 'rating' ? { ratings: BRANCHES.ratings }
            : key === 'vehicle' ? { vehicles: BRANCHES.vehicles }
            : { availability: BRANCHES.availability };
          return [key, await runLaddered(exclude, branch)];
        })
      )
    );

    const pick = (dimension, field) => extras[dimension]?.[field] ?? base[field];

    return this.shapeFacetResponse({
      total: base.total?.[0]?.value ?? 0,
      brands: pick('brand', 'brands') || [],
      categories: pick('category', 'categories') || [],
      vehicles: pick('vehicle', 'vehicles') || [],
      priceStats: (pick('price', 'priceStats') || [])[0] || null,
      ratings: (pick('rating', 'ratings') || [])[0] || null,
      availability: pick('availability', 'availability') || [],
      params,
    });
  }

  /**
   * Shape raw facet aggregates into the API contract the filter panel consumes.
   *
   * The panel is driven ENTIRELY by this response — values, counts, ordering and
   * price bounds. It used to assemble its own values from three global reference
   * lists (/categories, /brands, /vehicles) and look counts up afterwards, which is
   * why every zero-count value still rendered and was still clickable, and why
   * vehicle, rating and availability had no counts at all.
   *
   * Ordering, on every multi-value dimension: SELECTED first, then count
   * descending, then label. Selected-first matters because counts move as filters
   * change, and a checked box that jumps down the list as you use it feels broken.
   */
  shapeFacetResponse(raw) {
    const { params } = raw;
    const selectedBrands = new Set(normalizeList(params.brand).map((b) => b.toLowerCase()));
    const selectedRatings = new Set(normalizeList(params.rating).map(Number));

    const order = (a, b) =>
      Number(b.selected) - Number(a.selected)
      || b.count - a.count
      || String(a.label ?? a.value).localeCompare(String(b.label ?? b.value));

    const brands = (raw.brands || [])
      .filter((b) => b._id)
      .map((b) => ({
        // `name` is the legacy key the existing filter panel reads. Kept alongside
        // value/label so this response could replace the MongoDB one without a
        // simultaneous frontend change.
        name: b._id,
        value: b._id,
        label: b._id,
        count: b.count,
        selected: selectedBrands.has(String(b._id).toLowerCase()),
      }))
      .sort(order);

    const priceStats = raw.priceStats;
    const prices = (priceStats?.prices || []).filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
    const p95 = prices.length > 0 ? prices[Math.min(prices.length - 1, Math.floor(prices.length * 0.95))] : null;
    const bounds = priceStats ? buildPriceHistogramBounds(priceStats.min, priceStats.max, p95, 20) : [];
    // Counted in Node from the price list already in hand: a second $bucket pass
    // would need boundaries this function has only just computed.
    const histogram = bounds.map((b) => ({
      from: b.from,
      to: b.to,
      count: prices.filter((p) => p >= b.from && (b.to === null || p < b.to)).length,
    }));

    const r = raw.ratings;
    const ratings = r
      ? [4, 3, 2, 1].map((value) => ({
          value,
          count: r[`r${value}`] ?? 0,
          selected: selectedRatings.has(value),
        }))
      : [];

    const availabilityCounts = new Map((raw.availability || []).map((a) => [a._id, a.count]));
    const purchasable = [...PURCHASABLE_STOCK].reduce((sum, k) => sum + (availabilityCounts.get(k) || 0), 0);

    return {
      total: raw.total,
      brands,
      // Raw id sets — SearchService rolls these up, because the parent/child index
      // lives in categoryMappingService on that side.
      categoryIdSets: (raw.categories || []).map((c) => ({ _id: c._id, ids: c.ids })),
      // Raw id sets, like categoryIdSets above: SearchService resolves each vehicle
      // id to a make/model and unions the sets, so a product fitting several models
      // of one make counts ONCE toward that make. Renamed from `vehicleIdCounts`
      // when the shape changed, so a consumer left on the old contract breaks
      // loudly instead of reading `undefined` as zero.
      vehicleIdSets: (raw.vehicles || []).map((v) => ({ _id: v._id, ids: v.ids })),
      price: {
        min: priceStats?.min ?? 0,
        max: priceStats?.max ?? 0,
        selectedMin: params.minPrice != null ? Number(params.minPrice) : null,
        selectedMax: params.maxPrice != null ? Number(params.maxPrice) : null,
        histogram,
      },
      ratings,
      availability: [
        { value: 'in', label: 'In stock', count: purchasable,
          selected: params.inStock === 'true' || params.inStock === true },
      ],
    };
  }

  /**
   * The count pipeline behind a search's `pagination.total`.
   *
   * ── OPTIMIZATION PASS, 2026-09-01 (separate from the feature diff) ───────────
   *
   * This used to compute FIVE facet dimensions — brands, categories, vehicleTypes,
   * priceRanges, ratingRanges — on every single search, including two $lookups.
   * None of them was read by anything: the storefront sidebar calls
   * /products/facets, and that endpoint now runs its own disjunctive, data-derived
   * facet query (see getFacets). Only `total` was ever load-bearing.
   *
   * MEASURED on prod, 931 active products, median of 7:
   *
   *   previous pipeline (5 branches + 2 $lookup) ... 116 ms
   *   count only (this) ............................  96 ms   ← 20 ms / 17% saved
   *
   * The saving is per search, on the hot path, and it also removes the in-memory
   * $facet over the whole matched set — the stage that carried the 100 MB cliff the
   * original comment flagged as a few times' catalogue growth away.
   *
   * `$facet` is retained around the count purely so the result shape
   * (`{ total: [{ value: n }] }`) is unchanged for the caller.
   */
  buildFacetPipeline(searchStage) {
    return [
      { $search: searchStage },
      { $facet: { total: [{ $count: 'value' }] } },
    ];
  }

  /**
   * Map raw facet buckets into the exact response shape the storefront sidebar
   * already consumes.
   *
   * No longer takes `params`: its only use was `availability: [{ name:
   * !params.includeInactive }]`, and that flag is no longer read from user input
   * on this path (see buildFilters — it was publicly settable and lifted the
   * isActive filter). The dropped argument is left out of the signature rather
   * than renamed `_params`, since no caller has anything meaningful to pass.
   */
  shapeFacets(facetResult, total) {
    const countByKey = (rows) => new Map((rows || []).map((r) => [r._id, r.count]));
    const priceCounts = countByKey(facetResult.priceRanges);
    const ratingCounts = countByKey(facetResult.ratingRanges);

    const rangeFacet = (buckets, counts) =>
      buckets.map(({ key, from, to }) => ({ from, to, count: counts.get(key) || 0 }));

    return {
      categories: (facetResult.categories || []).map((b) => ({ name: b._id, count: b.count })),
      brands: (facetResult.brands || []).map((b) => ({ name: b._id, count: b.count })),
      vehicleTypes: (facetResult.vehicleTypes || []).map((b) => ({ name: b._id, count: b.count })),
      priceRanges: rangeFacet(PRICE_BUCKETS, priceCounts),
      ratingRanges: rangeFacet(RATING_BUCKETS, ratingCounts),
      // ES aggregated `isActive` here. Public search filters to active products,
      // so this was always a single bucket; it is reproduced rather than dropped
      // because the sidebar reads the shape.
      // Always `true`: this path is public-only, so every counted product is active.
      // Read `!params.includeInactive` until 2026-09-16, which let a query parameter
      // flip a label the same way it used to flip the actual filter.
      availability: [{ name: true, count: total }],
    };
  }

  /**
   * Autocomplete suggestions for the search box.
   *
   * Returns the same {suggestions, corrections, total} envelope Elasticsearch
   * returned, so the frontend needs no change.
   *
   * ⚠ `corrections` is ALWAYS EMPTY here, and that is deliberate — but it is no
   * longer because the capability is missing. Atlas Search has no spell suggester,
   * so the Elasticsearch `term` suggester was replaced by an index-derived probe
   * (see suggestCorrection). That probe lives on the RESULTS path instead, for two
   * reasons: this endpoint fires on every keystroke, and it has no trustworthy
   * "found nothing" signal to gate on (its suggestion list is padded by the
   * popular-query lane, which is fed by logged searches — including misspellings).
   *
   * The key is still returned so the response envelope is stable for any client
   * that reads it.
   *
   * What survives is the part shoppers actually use: partial words. The
   * `autocomplete` field type (edgeGram, 2–15 grams) matches "brak" → "Brake
   * Pads" from the second character, and `fuzzy` on the text lane still absorbs a
   * single typo in a long word.
   */
  async getSearchSuggestions(query, limit = 10) {
    const typedQuery = this.sanitizeQuery(query);
    if (!hasSearchableText(typedQuery)) return { suggestions: [], corrections: [], total: 0 };

    // The same reading of the search the results page will use, so the dropdown never
    // offers one lone "Foamcell" product for a search that finds twenty.
    const { tokens, alternatives } = rewriteSearch(
      typedQuery, await getSearchVocabulary(), { partial: true },
    );
    const rewritten = tokens.join(' ') !== rewriteSearch(typedQuery, null).typed;
    const safeQuery = rewritten ? tokens.join(' ') : typedQuery;
    const otherSpellings = alternatives.map((entries) => entries.join(' '));
    // A full part number offers that part and nothing that merely shares its "WP".
    const partNumber = isPartNumber(typedQuery);
    const partNumberClauses = ['sku', 'name', 'tags'].map((path) => ({ phrase: { query: typedQuery, path } }));
    const spellingClauses = otherSpellings.map((text) => ({
      autocomplete: { query: text, path: 'name', tokenOrder: 'sequential' },
    }));

    const lower = safeQuery.toLowerCase();

    const docs = await Product.collection
      .aggregate([
        {
          $search: {
            index: this.indexName,
            compound: {
              filter: [{ equals: { path: 'isActive', value: true } }],
              must: [
                {
                  compound: {
                    should: partNumber ? partNumberClauses : [
                      { autocomplete: { query: safeQuery, path: 'name', score: { boost: { value: 3 } } } },
                      {
                        text: {
                          query: safeQuery,
                          path: 'name',
                          // Spread, never `fuzzy: undefined`. The MongoDB driver
                          // does not ignore undefined by default — it serializes
                          // it as null, and Atlas rejects a null fuzzy option
                          // outright. A short query legitimately has no fuzzy
                          // clause, so the key must be absent, not empty.
                          ...(fuzzyFor(safeQuery) ? { fuzzy: fuzzyFor(safeQuery) } : {}),
                          score: { boost: { value: 2 } },
                        },
                      },
                      { text: { query: safeQuery, path: 'brand', score: { boost: { value: 2 } } } },
                      { text: { query: safeQuery, path: 'sku' } },
                      ...spellingClauses,
                    ],
                    minimumShouldMatch: 1,
                  },
                },
              ],
            },
          },
        },
        // Over-fetch relative to `limit`: one product contributes at most one name
        // suggestion but many products share a brand, so the dedupe below can
        // collapse a page of hits into very few entries.
        { $limit: Math.max(limit * 3, 30) },
        { $project: { name: 1, slug: 1, brand: 1, images: 1, categories: 1 } },
      ])
      .toArray();

    // Collected into TWO lists so the final order is products/brands first and
    // categories after — the order Elasticsearch produced, because it processed
    // the product+brand hits before the category hits.
    //
    // Order is not cosmetic here: the list is truncated to `limit`. Emitting
    // categories first let them consume the entire dropdown, so typing "brak"
    // returned five categories and not one product. Whoever is typing a product
    // name needs to see products.
    const productSuggestions = [];
    const categorySuggestions = [];
    const seenNames = new Set();
    const seenBrands = new Set();

    for (const doc of docs) {
      if (doc.name && !seenNames.has(doc.name.toLowerCase())) {
        seenNames.add(doc.name.toLowerCase());
        const images = normalizeImages(doc.images, doc.name);
        const primary = images.find((img) => img.isPrimary) || images[0];
        productSuggestions.push({
          id: `product-${doc._id}`,
          slug: doc.slug || undefined,
          text: doc.name,
          type: 'product',
          // ES read the first category's NAME off the denormalized document.
          // Here `categories` is an array of ObjectIds, so the name is looked up
          // in the taxonomy cache — no extra query, and null when unresolvable
          // exactly as before.
          category: this.firstCategoryName(doc.categories),
          imageUrl: primary?.url || null,
          value: doc.slug || doc._id,
        });
      }

      if (doc.brand && !seenBrands.has(doc.brand.toLowerCase())) {
        seenBrands.add(doc.brand.toLowerCase());
        productSuggestions.push({
          id: `brand-${doc.brand.toLowerCase().replace(/\s+/g, '-')}`,
          text: doc.brand,
          type: 'brand',
          value: doc.brand,
        });
      }
    }

    // Category names come from the in-memory taxonomy cache rather than from
    // product documents. ES had to read them off indexed products because its
    // documents carried denormalized category names; here the categories are a
    // small, already-loaded map, so matching them directly is both cheaper and
    // complete — a category with no matching product still suggests.
    if (!categoryMappingService.initialized) await categoryMappingService.initialize();
    const seenCategories = new Set();
    for (const category of categoryMappingService.getCategoryMap().values()) {
      const name = category?.name;
      if (!name) continue;
      const key = name.toLowerCase();
      if (seenCategories.has(key) || !key.includes(lower)) continue;
      seenCategories.add(key);
      categorySuggestions.push({
        id: `category-${key.replace(/\s+/g, '-')}`,
        text: name,
        type: 'category',
        value: name,
      });
    }

    // Popular-query lane. The Redis sorted set logSearchQuery writes has existed
    // since the migration and nothing ever read it back — while, separately,
    // nothing ever WROTE to it either, because addToSearchHistory had no callers.
    // Both halves are wired now, so real demand can lead the dropdown.
    //
    // Capped at 2 and placed FIRST: these are the highest-intent entries (a query
    // other shoppers actually ran), but the list truncates to `limit`, and the
    // category lane already demonstrated that letting one type lead unbounded eats
    // the entire dropdown.
    const querySuggestions = [];
    try {
      const popular = await this.getPopularTerms(7, 50);
      for (const { term } of popular) {
        if (querySuggestions.length >= 2) break;
        // Skip the term the user has already typed in full — suggesting it back is
        // not a suggestion.
        if (term === lower || !term.startsWith(lower)) continue;
        querySuggestions.push({
          id: `query-${term.replace(/\s+/g, '-')}`,
          text: term,
          type: 'query',
          value: term,
        });
      }
    } catch {
      // A search box must never fail because analytics did.
    }

    // `total` used to be `docs.length` — the OVER-FETCH cap (at most 30), not a
    // real total. Anything rendering "see all N results" was showing the size of
    // the suggestion probe. $searchMeta with a lowerBound count is the cheap way to
    // get a true figure; it is approximate by design and far cheaper than an exact
    // count, which is the right trade for a dropdown that fires on every keystroke.
    let total = docs.length;
    try {
      const meta = await Product.collection
        .aggregate([
          {
            $searchMeta: {
              index: this.indexName,
              count: { type: 'lowerBound' },
              // Mirrors the suggestion query's own recall, autocomplete lane
              // included. A plain `text` clause counts whole words only, so a
              // partial like "brak" — the entire point of an autocomplete
              // endpoint — counted zero while the dropdown showed six products.
              compound: {
                filter: [{ equals: { path: 'isActive', value: true } }],
                must: [{
                  compound: {
                    should: partNumber ? partNumberClauses : [
                      { autocomplete: { query: safeQuery, path: 'name' } },
                      { text: { query: safeQuery, path: 'name' } },
                      { text: { query: safeQuery, path: 'brand' } },
                      { text: { query: safeQuery, path: 'sku' } },
                      ...spellingClauses,
                    ],
                    minimumShouldMatch: 1,
                  },
                }],
              },
            },
          },
        ])
        .toArray();
      const counted = meta[0]?.count?.lowerBound ?? meta[0]?.count?.total;
      if (Number.isFinite(counted)) total = counted;
    } catch (error) {
      // A wrong-but-harmless count is better than a failed dropdown.
      console.error('[AtlasSearch] Suggestion count failed:', error.message);
    }

    const suggestions = [...querySuggestions, ...productSuggestions, ...categorySuggestions].slice(0, limit);

    // `corrections` is deliberately EMPTY on this endpoint — see the note on the
    // method above. A correction probe briefly lived here and was removed: this
    // route fires on every keystroke, and its only available "did we find nothing"
    // signal was `suggestions.length === 0`, which is not a search signal at all.
    // The popular-query lane injects any logged term that prefixes the input, and
    // logSearchQuery records misspellings too — so once one shopper searched
    // "wnich rope", every later search for "wnich" would have a non-empty
    // suggestion list and the correction would be suppressed. The more a typo was
    // searched, the more reliably its correction disappeared.
    //
    // Corrections now come from the RESULTS path (searchProducts), which gates on
    // the real hit count, runs once per search rather than per keystroke, and is
    // where the "Did you mean" is actually rendered.
    return { suggestions, corrections: [], total };
  }

  /** Resolve the first category ObjectId on a product to its display name, or null. */
  firstCategoryName(categories) {
    if (!Array.isArray(categories) || categories.length === 0) return null;
    const found = categoryMappingService.findCategory(String(categories[0]));
    return found?.name ?? null;
  }

  /**
   * Derive a "did you mean" suggestion from what the index actually contains.
   *
   * Atlas Search has no spell suggester of any kind — the Elasticsearch `term`
   * suggester it replaced has no equivalent — so `corrections` was hardcoded to an
   * empty array at the migration and has been dead ever since. The honest
   * replacement is to ask the index a deliberately loose question and mine the
   * answer: one fuzzy probe over `name` and `brand` with no minimumShouldMatch,
   * then a pure scoring pass (pickCorrection) to decide whether any candidate word
   * is close enough to be worth showing.
   *
   * Deliberately capped at one suggestion. A list of near-identical guesses is
   * noise; the value is entirely in the single best one.
   *
   * Best-effort: a failure here must never fail the search that triggered it.
   */
  async suggestCorrection(query) {
    // pickCorrection only ever considers tokens of 4+ characters, so a query with
    // no such token cannot produce a correction no matter what the probe returns.
    // Checking TOKENS rather than total length matters: "h4 blb" is six characters
    // but every token is too short, and measuring the whole string would fire a
    // maxEdits:2 fuzzy query that is structurally incapable of returning anything.
    const hasCorrectableToken = String(query || '')
      .split(/\s+/)
      .some((token) => token.length >= 4 && hasSearchableText(token));
    if (!hasCorrectableToken) return [];

    try {
      const docs = await Product.collection
        .aggregate([
          {
            $search: {
              index: this.indexName,
              compound: {
                filter: [{ equals: { path: 'isActive', value: true } }],
                should: [
                  { text: { query, path: 'name', fuzzy: { maxEdits: 2, prefixLength: 1 } } },
                  { text: { query, path: 'brand', fuzzy: { maxEdits: 2, prefixLength: 1 } } },
                ],
                minimumShouldMatch: 1,
              },
            },
          },
          { $limit: 20 },
          { $project: { name: 1, brand: 1 } },
        ])
        .toArray();

      const candidates = docs.flatMap((d) => [d.name, d.brand]).filter(Boolean);
      const best = pickCorrection(query, candidates);
      return best ? [{ original: best.original, suggested: best.suggested }] : [];
    } catch (error) {
      console.error('[AtlasSearch] Correction probe failed:', error.message);
      return [];
    }
  }

  /**
   * Record one search term.
   *
   * Redis, NOT MongoDB — and that is a deliberate, expensive lesson rather than a
   * preference. Elasticsearch stored one document per search in a `search_analytics`
   * index; the obvious port is one document per search in a Mongo collection, which
   * is exactly the shape that made `rate_limit_events` 95% of the database and
   * forced an Atlas tier upgrade. Per-request telemetry belongs in Redis counters.
   *
   * A sorted set per day gives popular-terms ranking for free and collapses N
   * searches of the same term into ONE member instead of N documents. The key
   * expires on its own, so retention needs no sweeper job.
   *
   * Best-effort by design: analytics must never fail a search. Every error is
   * swallowed after logging, matching the ES implementation's contract.
   *
   * `_userId` is accepted but deliberately UNUSED. Elasticsearch stored it on
   * every search document, and nothing ever read it back — getSearchAnalytics
   * only ever aggregated popular terms and daily volume. Keying counters per user
   * would multiply the cardinality of a telemetry store for a report that does
   * not exist. The parameter stays in the signature so the two engines remain
   * call-compatible and the capability can be restored deliberately.
   */
  async logSearchQuery(query, resultsCount = null, _userId = null) {
    const term = this.sanitizeQuery(query);
    if (!term) return;

    try {
      const redis = getRedisClient();
      if (!redis) return;

      const normalized = term.toLowerCase();
      const key = analyticsKey();
      await redis.zincrby(key, 1, normalized);
      await redis.expire(key, ANALYTICS_TTL_SECONDS);

      // A search that returned nothing is recorded separately. `null` means the
      // caller did not tell us the count — record the search but claim nothing
      // about its outcome, rather than guessing it was a hit or a miss.
      if (resultsCount === 0) {
        const zeroKey = zeroResultKey();
        await redis.zincrby(zeroKey, 1, normalized);
        await redis.expire(zeroKey, ANALYTICS_TTL_SECONDS);
      }
    } catch (error) {
      console.error('[AtlasSearch] Failed to log search query:', error.message);
    }
  }

  /**
   * Popular search terms over the last `days`, most-searched first.
   *
   * Reads the same sorted sets logSearchQuery writes. Used by the suggestion
   * endpoint to offer a query-suggestion lane — the data was already being
   * collected and nothing read it back.
   */
  async getPopularTerms(days = 7, limit = 50) {
    const redis = getRedisClient();
    if (!redis) return [];

    const totals = new Map();
    const now = new Date();
    try {
      for (let i = 0; i < days; i += 1) {
        const day = new Date(now);
        day.setUTCDate(day.getUTCDate() - i);
        const flat = await redis.zrange(analyticsKey(day), 0, -1, 'WITHSCORES');
        for (let j = 0; j < flat.length; j += 2) {
          totals.set(flat[j], (totals.get(flat[j]) || 0) + (Number(flat[j + 1]) || 0));
        }
      }
    } catch (error) {
      // Analytics must never break a search box.
      console.error('[AtlasSearch] Failed to read popular terms:', error.message);
      return [];
    }

    return Array.from(totals.entries())
      .map(([term, count]) => ({ term, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  /**
   * Popular terms and per-day volume for the admin analytics screen.
   *
   * Reproduces the two ES aggregations (`popular_terms` over 20 buckets and a
   * daily `date_histogram`) by walking one sorted set per day in the range. The
   * range is capped because each day is one Redis round trip — an unbounded date
   * range from the admin UI would otherwise fan out to hundreds of calls.
   */
  async getSearchAnalytics(startDate, endDate) {
    const redis = getRedisClient();
    if (!redis) return { popularTerms: [], zeroResultTerms: [], searchesOverTime: [] };

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      return { popularTerms: [], zeroResultTerms: [], searchesOverTime: [] };
    }

    const MAX_DAYS = 180;
    const days = [];
    for (let d = new Date(start); d <= end && days.length < MAX_DAYS; d.setUTCDate(d.getUTCDate() + 1)) {
      days.push(new Date(d));
    }

    const totals = new Map();
    const zeroTotals = new Map();
    const searchesOverTime = [];

    for (const day of days) {
      const key = analyticsKey(day);
      // withscores returns a flat [member, score, member, score, …] array.
      const flat = await redis.zrange(key, 0, -1, 'WITHSCORES');
      let dayTotal = 0;
      for (let i = 0; i < flat.length; i += 2) {
        const term = flat[i];
        const count = Number(flat[i + 1]) || 0;
        dayTotal += count;
        totals.set(term, (totals.get(term) || 0) + count);
      }
      searchesOverTime.push({ date: day.toISOString().slice(0, 10), count: dayTotal });

      const zeroFlat = await redis.zrange(zeroResultKey(day), 0, -1, 'WITHSCORES');
      for (let i = 0; i < zeroFlat.length; i += 2) {
        zeroTotals.set(zeroFlat[i], (zeroTotals.get(zeroFlat[i]) || 0) + (Number(zeroFlat[i + 1]) || 0));
      }
    }

    const rank = (map) => Array.from(map.entries())
      .map(([term, count]) => ({ term, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    return {
      popularTerms: rank(totals),
      // What shoppers looked for and did not find — the report that says what to
      // stock or alias next. Empty until logSearchQuery starts receiving counts.
      zeroResultTerms: rank(zeroTotals),
      searchesOverTime,
    };
  }

  /**
   * Interface parity with the Elasticsearch service, which had a client holding
   * sockets to close. Atlas Search runs over the shared Mongoose connection, which
   * server.js owns and closes; tearing it down here would disconnect the whole app.
   */
  async shutdown() {
    this.__resetReadiness();
  }

  getConnectionStatus() {
    return {
      engine: 'atlas',
      index: this.indexName,
      available: this.readiness.ready,
      status: this.readiness.status,
      // Surfaced so an operator can see which index-dependent features are live
      // without reading the index definition by hand.
      capabilities: this.readiness.capabilities,
      lastChecked: this.readiness.lastChecked,
    };
  }
}

export default new AtlasSearchService();
