/**
 * Has a page-translate feature (Chrome's "Translate this page", Google Translate)
 * rewritten this page?
 *
 * Translation replaces our text with its own <font> elements behind React's back. React
 * can then fail to remove or insert a node it still believes is there and the page
 * crashes ("Failed to execute 'removeChild' on 'Node'"). This tells the error reporter
 * whether that was going on, so the crash can be traced instead of guessed at.
 *
 * The answer is REMEMBERED: a crash that reaches app/global-error.tsx replaces <html>,
 * and with it the class that shows the page was translated.
 */
const TRANSLATED_CLASS = /\btranslated-(ltr|rtl)\b/;

let seen = false;

export function isPageTranslated(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (seen) return true;
  try {
    if (!doc?.documentElement) return false;
    seen =
      TRANSLATED_CLASS.test(doc.documentElement.className) ||
      doc.querySelector('font[style*="vertical-align"]') !== null;
  } catch {
    /* diagnostics only */
  }
  return seen;
}

/** Watches one attribute of one element, so it costs nothing while a page is not translated. */
export function startTranslationWatch(win: (Window & typeof globalThis) | undefined = typeof window !== 'undefined' ? window : undefined): void {
  try {
    if (!win || typeof win.MutationObserver !== 'function' || !win.document?.documentElement) return;
    const observer = new win.MutationObserver(() => {
      if (isPageTranslated(win.document)) observer.disconnect();
    });
    observer.observe(win.document.documentElement, { attributes: true, attributeFilter: ['class'] });
  } catch {
    /* diagnostics only */
  }
}

/** Test seam. */
export function resetPageTranslation(): void {
  seen = false;
}

startTranslationWatch();
