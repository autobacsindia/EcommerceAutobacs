/**
 * Code 128 barcode encoder (pure, no dependencies) for the supplier's printed
 * labels. Code 128 reads on every phone camera and shop scanner, and takes any
 * printable ASCII — so a supplier's own SKU ("WB-18-HY") prints as well as a
 * maker's 13-digit EAN.
 *
 * Code set B carries text; code set C packs two digits into one symbol, so runs
 * of digits use C (a 13-digit EAN needs 9 symbols instead of 15). That keeps
 * bars wide enough to scan on small labels.
 *
 * Output is a list of bar/space widths in modules, starting with a bar.
 */

// Symbol widths (bar, space, bar, space, bar, space), values 0–105; 106 = stop.
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export const CODE_B = 100; // "switch to B" (in set C)
export const CODE_C = 99; // "switch to C" (in set B)
export const START_B = 104;
export const START_C = 105;
export const STOP = 106;
/** Clear space each side, in modules (the Code 128 minimum). */
export const QUIET_MODULES = 10;

const PRINTABLE = /^[\x20-\x7E]+$/;

/** True when Code 128 set B/C can carry `text` (printable ASCII, non-empty). */
export const encodable = (text) => typeof text === 'string' && PRINTABLE.test(text);

const isDigit = (c) => c >= '0' && c <= '9';
const digitRun = (text, i) => {
  let n = 0;
  while (i + n < text.length && isDigit(text[i + n])) n += 1;
  return n;
};

/**
 * The symbol values for `text` (start, data, check, stop). Throws on text that
 * is empty or not printable ASCII.
 */
export function symbols(text) {
  if (!encodable(text)) throw new Error('Code 128 takes printable ASCII only');
  const out = [];
  let set;
  let i = 0;

  // Start in C when the text opens with enough digits to pay for it.
  const lead = digitRun(text, 0);
  if (lead === text.length ? lead >= 2 && lead % 2 === 0 : lead >= 4) {
    set = 'C';
    out.push(START_C);
  } else {
    set = 'B';
    out.push(START_B);
  }

  while (i < text.length) {
    if (set === 'C') {
      if (digitRun(text, i) >= 2) {
        out.push(Number(text.slice(i, i + 2)));
        i += 2;
        continue;
      }
      out.push(CODE_B);
      set = 'B';
      continue;
    }
    // Set B: switch to C for an even run of 4+ digits at the end, or 6+ inside.
    const run = digitRun(text, i);
    const atEnd = i + run === text.length;
    if ((atEnd && run >= 4) || run >= 6) {
      // An odd run leaves its first digit in B so C gets whole pairs.
      if (run % 2 === 1) {
        out.push(text.charCodeAt(i) - 32);
        i += 1;
      }
      out.push(CODE_C);
      set = 'C';
      continue;
    }
    out.push(text.charCodeAt(i) - 32);
    i += 1;
  }

  // Check symbol: start value + each data value × its position, mod 103.
  let sum = out[0];
  for (let k = 1; k < out.length; k += 1) sum += out[k] * k;
  out.push(sum % 103, STOP);
  return out;
}

/** Bar/space widths in modules (first is a bar), without quiet zones. */
export function widths(text) {
  const w = [];
  for (const s of symbols(text)) for (const ch of PATTERNS[s]) w.push(Number(ch));
  return w;
}

/** Total width in modules including both quiet zones. */
export const moduleCount = (text) => widths(text).reduce((a, b) => a + b, 0) + 2 * QUIET_MODULES;

export const _PATTERNS = PATTERNS; // tests only
