/**
 * Reads a search the way the shopper meant it: joined words, split words, typos.
 *
 * Pure functions over a vocabulary built from the catalogue itself (see
 * services/searchVocabularyService.js). No hand-written word list decides that
 * "foamcell" and "foam cell" are one thing — our own product text contains both
 * spellings, and that is the evidence.
 *
 * Two different operations, deliberately kept apart:
 *
 *  • SPACING — "foamcell" / "foam cell" / "foam-cell". The words are right, only the
 *    gaps differ, so both spellings are searched together. This only ever ADDS.
 *  • SPELLING — "ironmen" → "ironman". Used only when the catalogue has never seen
 *    the word (or the exact words match no product at all), so a correctly spelled
 *    search that finds something is never rewritten.
 *
 * Decided from the vocabulary alone, never from how many results a query returned.
 * The grid, the filter sidebar, page 2 and the dropdown therefore all read a search
 * the same way, and a filter that empties the list cannot trigger a "correction".
 */
import { STOPWORDS } from '../config/searchSynonyms.js';
import { editDistance } from './searchHelpers.js';

/** Longer searches are pasted titles: already specific, and not worth the work. */
const MAX_TOKENS = 8;
const MAX_ALTERNATIVES = 4;
/** Words of up to this many typed pieces can be one catalogue word ("4 x 4"). */
const MAX_JOIN = 3;
/**
 * The typed spelling gives way to the other one only when it is a rarity in the
 * catalogue AND the other is far more common ("foamcell" 2 products, "foam cell" 17).
 * Otherwise what was typed keeps leading and the other spelling is added behind it.
 */
const RARE_SPELLING_MAX = 3;
const DOMINANCE = 5;

const hasDigit = (word) => /\d/.test(word);
const isStopword = (word) => STOPWORDS.has(word);

/**
 * Text → the words the search index sees. Atlas's standard analyzer breaks on
 * hyphens and slashes, and a clause for "foam-cell" then matches "foam" OR "cell" —
 * 676 products instead of 17. Splitting here makes every piece required.
 * Dots and commas inside numbers stay ("4.5", "9,500"), as the analyzer keeps them.
 */
export function searchWords(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/(?<!\d),|,(?!\d)/g, ' ')
    .split(/[\s\-‐-―/+&|()[\]{}"“”:;!?*#]+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
}

/** A typed part number such as "WP-21915": letters and a long number, hyphenated. */
export function isPartNumber(term) {
  const text = String(term ?? '').trim();
  return /^[a-z0-9]+(?:[-_/][a-z0-9]+)+$/i.test(text) && /[a-z]/i.test(text) && /\d{4,}/.test(text);
}

/** Rough English sound of a word, so "sell"/"cell" and "break"/"brake" compare equal. */
export function soundKey(word) {
  return String(word)
    .replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/wh/g, 'w').replace(/^kn/, 'n')
    .replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's')
    .replace(/(?!^)[aeiouyhw]/g, '')
    .replace(/(.)\1+/g, '$1');
}

/**
 * Build the vocabulary.
 *
 * @param {Array<{name, brand, sku, tags, variants}>} products active products
 * @param {{vehicleWords?: string[], protectedWords?: string[]}} extra vehicleWords
 *        are cars; both lists count as correctly spelled.
 */
export function buildVocabulary(products, { vehicleWords = [], protectedWords = [] } = {}) {
  const postings = new Map(); // word → Set(product index)
  const phraseDocs = new Map(); // "foam cell" → number of products
  const vehicles = new Set(vehicleWords.flatMap(searchWords).filter((w) => !hasDigit(w) && w.length > 2));

  products.forEach((product, index) => {
    const phrases = new Set();
    const texts = [product.name, product.brand, product.sku]
      .concat(product.tags || [], (product.variants || []).map((v) => v?.label));
    for (const text of texts) {
      const words = searchWords(text);
      words.forEach((word, i) => {
        if (!postings.has(word)) postings.set(word, new Set());
        postings.get(word).add(index);
        for (let n = 2; n <= MAX_JOIN && i + n <= words.length; n += 1) {
          phrases.add(words.slice(i, i + n).join(' '));
        }
      });
    }
    for (const phrase of phrases) phraseDocs.set(phrase, (phraseDocs.get(phrase) || 0) + 1);
  });

  // "foamcell" → "foam cell": the most common spaced spelling of a joined word.
  const spacedByJoined = new Map();
  for (const [phrase, count] of phraseDocs) {
    if (!isSplittable(phrase.split(' '), count)) continue;
    const joined = phrase.replace(/ /g, '');
    const current = spacedByJoined.get(joined);
    if (!current || count > current.count) spacedByJoined.set(joined, { phrase, count });
  }

  const known = new Set([...postings.keys(), ...vehicles, ...protectedWords.flatMap(searchWords)]);
  const df = (word) => postings.get(word)?.size || 0;
  return {
    size: products.length,
    postings,
    phraseDocs,
    spacedByJoined,
    vehicles,
    known,
    df,
    phraseDf: (phrase) => phraseDocs.get(phrase) || 0,
    sortedWords: [...postings.keys()].sort(),
    sortedJoined: [...spacedByJoined.keys()].sort(),
    // Correcting to a word one product uses once would trade one typo for another.
    // Protected words count too: "amplifier" is in no product text, but it leads to Audio.
    correctable: [...new Set([
      ...[...postings.keys()].filter((w) => w.length >= 3 && df(w) >= 2),
      ...protectedWords.flatMap(searchWords).filter((w) => w.length >= 5),
    ])].filter((w) => !hasDigit(w) && !isStopword(w)).map((word) => ({ word, sound: soundKey(word) })),
  };
}

/** Guards against coincidences: "for d-max" must not make "ford" mean "for d". */
function isSplittable(parts, count) {
  if (parts.some(isStopword)) return false;
  if (parts.join('').length < 4) return false;
  // "v cross" and "d max" are real, but a lone letter needs more evidence.
  return !parts.some((p) => p.length === 1) || count >= 3;
}

const dominates = (other, typed) => typed <= RARE_SPELLING_MAX && other >= Math.max(1, typed * DOMINANCE);

/**
 * Settle the spacing. Each piece of the result is what was typed there, how it should
 * be searched, and any other spelling worth searching alongside.
 */
function resolveSpacing(typed, vocab) {
  const pieces = [];
  for (let i = 0; i < typed.length;) {
    let used = 0;
    for (let n = Math.min(MAX_JOIN, typed.length - i); n >= 2 && !used; n -= 1) {
      const span = typed.slice(i, i + n);
      const phrase = span.join(' ');
      const joined = span.join('');
      if (joined.length < 4 && !hasDigit(joined)) continue;
      const joinedDf = vocab.df(joined);
      if (!joinedDf && !(vocab.known.has(joined) && !vocab.phraseDf(phrase))) continue;
      const phraseDf = vocab.phraseDf(phrase);
      if (span.some(isStopword)) {
        // "for tuner" is "fortuner"; "for d" is not "ford".
        if (joined.length < 6 || phraseDf > 0) continue;
      }
      const join = phraseDf === 0 || dominates(joinedDf, phraseDf);
      pieces.push({ typed: phrase, use: join ? joined : phrase, other: join ? phrase : joined, spaced: join });
      used = n;
    }
    if (!used) {
      const word = typed[i];
      const spaced = vocab.spacedByJoined.get(word);
      const df = vocab.df(word);
      if (spaced && (df === 0 || spaced.count >= 2)) {
        const split = dominates(spaced.count, df);
        pieces.push({ typed: word, use: split ? spaced.phrase : word, other: split ? word : spaced.phrase, spaced: split });
      } else {
        pieces.push({ typed: word, use: word });
      }
      used = 1;
    }
    i += used;
  }
  return pieces;
}

/** Number of products carrying every one of these words. */
function matchCount(words, vocab) {
  const sets = words.map((w) => vocab.postings.get(w)).sort((a, b) => (a?.size || 0) - (b?.size || 0));
  if (sets.length === 0 || !sets[0]) return 0;
  let count = 0;
  for (const id of sets[0]) if (sets.every((s) => s?.has(id))) count += 1;
  return count;
}

/** Whether some product carries this word together with the shopper's other real words. */
function sharesAProduct(candidate, index, words, vocab) {
  const others = words.filter((w, i) => i !== index && vocab.df(w) > 0);
  return matchCount([candidate, ...others], vocab) > 0;
}

/** How many typing slips a word of this length may contain and still be recognised. */
function typoBudget(word, sameSound) {
  if (word.length >= 8) return sameSound ? 3 : 2;
  if (word.length >= 5) return sameSound ? 2 : 1;
  return 1;
}

/**
 * The catalogue word this one was meant to be, or null when there is no clear answer.
 *
 * Best = appears next to the shopper's other words, then fewest slips, then same
 * sound, then the more common word. A car is only guessed when it is one slip away
 * and no second car fits as well: the wrong car is worse than no correction.
 */
function correctWord(word, index, words, vocab, { mustFit = false } = {}) {
  const sound = soundKey(word);
  const previous = words[index - 1];
  const next = words[index + 1];
  const matches = [];
  for (const candidate of vocab.correctable) {
    if (candidate.word === word) continue;
    const sameSound = candidate.sound === sound;
    if (!sameSound && candidate.word[0] !== word[0]) continue;
    // Short words are one slip from everything, so they must sound the same or fit the phrase.
    const budget = typoBudget(word, sameSound);
    const distance = editDistance(word, candidate.word, budget);
    if (distance > budget) continue;
    const nearby = (previous ? vocab.phraseDf(`${previous} ${candidate.word}`) : 0)
      + (next ? vocab.phraseDf(`${candidate.word} ${next}`) : 0);
    if (word.length < 4 && !(nearby && sameSound)) continue;
    if (word.length === 4 && !nearby && !(sameSound && distance <= 1 && sharesAProduct(candidate.word, index, words, vocab))) continue;
    if (mustFit && !nearby) continue;
    matches.push({ word: candidate.word, distance, sameSound, nearby, df: vocab.df(candidate.word) });
  }
  matches.sort((a, b) => (b.nearby > 0) - (a.nearby > 0)
    || a.distance - b.distance
    || b.sameSound - a.sameSound
    || b.nearby - a.nearby
    || b.df - a.df);

  const [best] = matches;
  if (!best) return null;
  if (vocab.vehicles.has(best.word)) {
    const rival = matches.find((m) => m !== best && vocab.vehicles.has(m.word) && m.distance <= best.distance);
    if (rival || (best.distance > 1 && !best.sameSound)) return null;
  }
  return best.word;
}

/** Every combination of the spellings, first choice first, capped. */
function combine(pieces) {
  let lists = [[]];
  for (const { use, other } of pieces) {
    const options = other ? [use, other] : [use];
    lists = options.flatMap((option) => lists.map((list) => [...list, option])).slice(0, MAX_ALTERNATIVES + 1);
  }
  return lists.slice(1);
}

/**
 * Read a search.
 *
 * @param {string} term the raw (sanitised) search
 * @param {object|null} vocab from buildVocabulary; null = no catalogue knowledge yet,
 *        and the words are searched exactly as typed.
 * @param {{spelling?: boolean, partial?: boolean}} options
 *        spelling: allow typo correction (off for staff lists, which hold drafts the
 *        vocabulary has never seen). partial: the last word is still being typed.
 * @returns {{tokens: string[], alternatives: string[][], typed: string, corrected: string|null}}
 *          tokens — the words to require; alternatives — other spellings of the whole
 *          search, an entry containing a space being an exact phrase; typed — the words
 *          as they were typed; corrected — the text to show the shopper when it differs from what they typed.
 */
export function rewriteSearch(term, vocab, { spelling = true, partial = false } = {}) {
  const typed = searchWords(term);
  const content = typed.filter((w) => !isStopword(w));
  const plain = content.length ? content : typed;
  const asTyped = { tokens: plain, alternatives: [], typed: plain.join(' '), corrected: null };
  if (!vocab || !vocab.size || plain.length === 0 || typed.length > MAX_TOKENS) return asTyped;

  // A part number is matched as it stands. A near miss is a different part.
  if (isPartNumber(term)) return asTyped;

  if (partial) {
    const last = plain[plain.length - 1];
    const finished = finishWord(last, vocab);
    if (finished) return { ...asTyped, tokens: [...plain.slice(0, -1), ...finished] };
  }

  const pieces = resolveSpacing(typed, vocab).filter((p) => !isStopword(p.typed));
  if (pieces.length === 0) return asTyped;

  // Spelling, on the words that are left after the spacing is settled.
  let respelled = false;
  if (spelling) {
    const words = pieces.flatMap((p) => p.use.split(' '));
    const singles = pieces.map((p, i) => ({ p, at: pieces.slice(0, i).reduce((n, q) => n + q.use.split(' ').length, 0) }))
      .filter(({ p }) => !p.other && !p.use.includes(' '));
    const apply = ({ p, at }, options) => {
      const better = correctWord(p.use, at, words, vocab, options);
      if (!better) return false;
      words[at] = better;
      p.use = better;
      respelled = true;
      return true;
    };

    const unknown = singles.filter(({ p }) => !hasDigit(p.use) && p.use.length >= 3 && !vocab.known.has(p.use)
      && !(partial && p === pieces[pieces.length - 1] && startsAnyWord(p.use, vocab)));
    // Twice, so a word can lean on a neighbour that was itself misspelled.
    const left = unknown.filter((s) => !apply(s, { mustFit: true }));
    left.forEach((s) => apply(s, {}));

    // Real words used by mistake ("break pads"): only when no product has all the
    // words, and only for a rare word whose replacement sits next to another one.
    if (!partial && unknown.length === 0 && words.length > 1 && matchCount(words, vocab) === 0) {
      for (const s of singles) {
        const word = s.p.use;
        if (hasDigit(word) || word.length < 4 || vocab.vehicles.has(word) || vocab.df(word) > RARE_SPELLING_MAX) continue;
        const better = correctWord(word, s.at, words, vocab, { mustFit: true });
        if (!better || vocab.df(better) < vocab.df(word) * DOMINANCE) continue;
        const trial = words.map((w, i) => (i === s.at ? better : w));
        if (matchCount(trial, vocab) === 0) continue;
        words[s.at] = better;
        s.p.use = better;
        respelled = true;
        break;
      }
    }
  }

  const tokens = pieces.flatMap((p) => p.use.split(' '));
  const alternatives = combine(pieces);
  // What was typed is always searched too: a product added since the vocabulary was
  // last read may use a word this file believes is a typo.
  if (respelled) alternatives.push(plain);

  const seen = new Set([tokens.join('\n')]);
  const unique = alternatives.filter((list) => {
    const key = list.join('\n');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const changed = respelled || pieces.some((p) => p.spaced && vocab.phraseDf(p.typed) === 0 && vocab.df(p.typed) === 0);
  return { tokens, alternatives: unique, typed: asTyped.typed, corrected: changed ? tokens.join(' ') : null };
}

/** First index in a sorted list whose entry is >= prefix. */
function lowerBound(sorted, prefix) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] < prefix) low = mid + 1;
    else high = mid;
  }
  return low;
}

const startsAnyWord = (prefix, vocab) => vocab.sortedWords[lowerBound(vocab.sortedWords, prefix)]?.startsWith(prefix) || false;

/**
 * A half-typed joined word: "foamce" → ["foam", "ce"], so the dropdown can already
 * offer "Foam Cell" products. Only when no commonly used word starts that way.
 */
function finishWord(prefix, vocab) {
  if (prefix.length < 5 || hasDigit(prefix)) return null;
  for (let i = lowerBound(vocab.sortedWords, prefix); vocab.sortedWords[i]?.startsWith(prefix); i += 1) {
    if (vocab.df(vocab.sortedWords[i]) > RARE_SPELLING_MAX) return null;
  }
  let best = null;
  for (let i = lowerBound(vocab.sortedJoined, prefix); vocab.sortedJoined[i]?.startsWith(prefix); i += 1) {
    const entry = vocab.spacedByJoined.get(vocab.sortedJoined[i]);
    if (entry.count >= DOMINANCE && (!best || entry.count > best.count)) best = entry;
  }
  if (!best) return null;
  const words = [];
  let rest = prefix;
  for (const part of best.phrase.split(' ')) {
    if (!rest) break;
    words.push(part.slice(0, rest.length));
    rest = rest.slice(part.length);
  }
  return words;
}
