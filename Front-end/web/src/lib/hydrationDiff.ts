/**
 * WHERE did the page React built differ from the page our server sent?
 *
 * A production React error #418 only says "the HTML didn't match". React then throws the
 * server's copy of that part of the page away and builds it again. This watches the page
 * for exactly that swap and works out the first place the two copies differ, so the cause
 * can be read off the Website errors page instead of guessed at.
 *
 * Reports the SHAPE only: tag names, the first two class names and how many children, for
 * example `div.sp-wrap>nav.flex: 1 -> 16 children`. Never links or any other attribute.
 *
 * When only the wording differs it reports the PATTERN of that wording, never the words:
 * every letter becomes `a` and every digit `9`, for example `p.price>span text "₹9,999" -> "$99.99"`.
 */

/** Pieces to keep: enough for one swap, and never a memory leak on a busy page. */
const MAX_KEPT = 40;
const MAX_REPORT = 180;
const WATCH_MS = 15_000;
/** Nodes compared per report, so a huge page cannot hold up a visitor's phone. */
const MAX_COMPARED = 5_000;

interface Change {
  kind: 'out' | 'in';
  parent: Node;
  el: Element;
}

/** Whole pieces of page going out and coming in, oldest first. */
let changes: Change[] = [];
let observer: MutationObserver | null = null;

const isElement = (node: Node): node is Element => node.nodeType === 1;
/** Next puts scripts, styles and templates in the page while it streams; React ignores them. */
const isContent = (el: Element) => !/^(script|style|link|template|meta)$/i.test(el.tagName);
const contentChildren = (el: Element) => Array.from(el.children).filter(isContent);

function label(el: Element): string {
  const classes = Array.from(el.classList).slice(0, 2).map((c) => `.${c.slice(0, 24)}`).join('');
  return `${el.tagName.toLowerCase()}${classes}`;
}

/** The first difference between two copies of the same part of the page, or '' if none. */
export function firstDifference(server: Element, client: Element): string {
  let budget = MAX_COMPARED;
  const walk = (a: Element, b: Element, path: string[]): string => {
    if (budget-- <= 0) return '';
    const here = [...path, label(a)];
    // The last few steps say where; the full path would not fit.
    const at = () => here.slice(-3).join('>');
    if (a.tagName !== b.tagName) return `${at()} -> ${label(b)}`;
    const left = contentChildren(a);
    const right = contentChildren(b);
    const shared = Math.min(left.length, right.length);
    for (let i = 0; i < shared; i += 1) {
      const found = walk(left[i], right[i], here);
      if (found) return found;
    }
    if (left.length !== right.length) {
      const extra = left.length > right.length ? left[shared] : right[shared];
      return `${at()}: ${left.length} -> ${right.length} children, first ${left.length > right.length ? 'lost' : 'new'} ${label(extra)}`;
    }
    return '';
  };
  return walk(server, client, []);
}

/** The element's own text, without its children's. React's comment markers are not text. */
const ownText = (el: Element) =>
  Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.nodeValue ?? '').join('');

/** Room either side of the first changed character: enough to recognise a price or a date. */
const TEXT_BEFORE = 6;
const TEXT_KEPT = 24;

/** Letters and digits hidden; invisible characters spelled out, as they are a likely cause. */
function maskText(text: string): string {
  return text
    .replace(/\p{L}|\p{M}/gu, 'a')
    .replace(/\p{N}/gu, '9')
    .replace(/[^\S ]|[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`);
}

/**
 * Where the wording first differs between two copies of the same shape, masked; '' if nowhere.
 * No colon after the place: the backend scrubber reads `card: "…"` as a secret and removes it.
 */
export function firstTextDifference(server: Element, client: Element): string {
  let budget = MAX_COMPARED;
  const walk = (a: Element, b: Element, path: string[]): string => {
    if (budget-- <= 0) return '';
    const here = [...path, label(a)];
    const left = ownText(a);
    const right = ownText(b);
    if (left !== right) {
      let i = 0;
      while (i < left.length && left[i] === right[i]) i += 1;
      const from = Math.max(0, i - TEXT_BEFORE);
      const show = (t: string) => `"${maskText(t.slice(from, from + TEXT_KEPT))}"`;
      return `${here.slice(-2).join('>')} text ${show(left)} -> ${show(right)}`;
    }
    const kids = contentChildren(b);
    for (const [i, child] of contentChildren(a).entries()) {
      const found = kids[i] && walk(child, kids[i], here);
      if (found) return found;
    }
    return '';
  };
  return walk(server, client, []);
}

function keep(records: MutationRecord[]): void {
  for (const record of records) {
    const log = (kind: Change['kind']) => (n: Node) => {
      if (isElement(n) && isContent(n)) changes.push({ kind, parent: record.target, el: n });
    };
    record.removedNodes.forEach(log('out'));
    record.addedNodes.forEach(log('in'));
  }
  changes = changes.slice(-MAX_KEPT);
}

function stop(): void {
  observer?.disconnect();
  observer = null;
  // Let go of the old nodes: they are detached copies of whole page sections.
  changes = [];
}

/** Starts watching. Must run before React takes over the page. Stops itself after 15 seconds. */
export function startSwapWatch(win: (Window & typeof globalThis) | undefined = typeof window !== 'undefined' ? window : undefined): void {
  try {
    if (!win || typeof win.MutationObserver !== 'function' || !win.document?.documentElement) return;
    stop();
    observer = new win.MutationObserver(keep);
    observer.observe(win.document.documentElement, { childList: true, subtree: true });
    win.setTimeout(stop, WATCH_MS);
  } catch {
    /* diagnostics only */
  }
}

/**
 * The latest swap: pieces that came in, and the pieces that went out of the same place just
 * before them. Next's own swap (loading skeleton -> content) looks alike but comes earlier.
 */
function latestSwap(): { out: Element[]; in: Element[] } | null {
  const parents = Array.from(new Set(changes.map((c) => c.parent).reverse()));
  for (const parent of parents) {
    const here = changes.filter((c) => c.parent === parent);
    let i = here.length;
    while (i > 0 && here[i - 1].kind === 'in') i -= 1;
    let j = i;
    while (j > 0 && here[j - 1].kind === 'out') j -= 1;
    if (i < here.length && j < i) {
      return { out: here.slice(j, i).map((c) => c.el), in: here.slice(i).map((c) => c.el) };
    }
  }
  return null;
}

/**
 * The first difference in the latest swap: the shape if that differs, else the wording
 * (masked). 'same' when neither does; '' when no swap was seen.
 */
export function describeSwap(): string {
  try {
    // React reports the error straight after the swap, before the observer is called back.
    if (observer) keep(observer.takeRecords());
    const swap = latestSwap();
    if (!swap) return '';
    const shared = Math.min(swap.out.length, swap.in.length);
    for (let i = 0; i < shared; i += 1) {
      const found = firstDifference(swap.out[i], swap.in[i]);
      if (found) return found.slice(0, MAX_REPORT);
    }
    if (swap.out.length !== swap.in.length) return `${swap.out.length} -> ${swap.in.length} pieces`;
    for (let i = 0; i < shared; i += 1) {
      const found = firstTextDifference(swap.out[i], swap.in[i]);
      if (found) return found.slice(0, MAX_REPORT);
    }
    return 'same';
  } catch {
    return '';
  }
}
