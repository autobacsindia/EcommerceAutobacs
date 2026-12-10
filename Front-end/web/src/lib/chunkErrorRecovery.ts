/**
 * Recovery from a failed script ("chunk") download — see app/global-error.tsx.
 *
 * A reload fixes a missing chunk almost every time, but reloading on EVERY error
 * would loop forever on a real bug. So we reload at most once per window per
 * tab, remembered in sessionStorage. If storage is unavailable (private mode,
 * blocked site data) we do not auto-reload at all: without a memory of the last
 * attempt we cannot prove we are not about to loop.
 */

const KEY = 'chunk-reload-at';
/** A second chunk failure within this window shows the error page instead. */
export const AUTO_RELOAD_WINDOW_MS = 60_000;

/**
 * True for a page that broke because a DOWNLOAD was cut short — what a reload fixes:
 *  - webpack: ChunkLoadError / "Loading chunk 123 failed"; CSS: "Loading CSS chunk";
 *    native import(): "Failed to fetch dynamically imported module";
 *  - React's page-data stream (RSC) ending early: exactly "Connection closed." —
 *    the phone lost signal while the page was still arriving. Seen on the home page
 *    from Android phones (Website errors, Nov–Dec 2026); it showed the whole-page
 *    error screen although a reload loads the page fine. Exact match only, so an
 *    unrelated error that merely mentions a connection is not swallowed.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === 'ChunkLoadError') return true;
  const msg = typeof message === 'string' ? message : '';
  return /Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|^Connection closed\.$/i.test(msg);
}

/** Set once this page load has started its one automatic reload. */
let reloadStarted = false;

/** Whether an auto-reload is allowed right now — a peek: records nothing. */
function canAutoReload(now: number): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(KEY) || 0);
    return !(last && now - last < AUTO_RELOAD_WINDOW_MS);
  } catch {
    return false;
  }
}

/** True (and records the attempt) when this tab has not auto-reloaded recently. */
export function shouldAutoReload(now: number = Date.now()): boolean {
  if (!canAutoReload(now)) return false;
  try {
    window.sessionStorage.setItem(KEY, String(now));
  } catch {
    return false;
  }
  reloadStarted = true;
  return true;
}

/**
 * True when this error is a failed script download that the automatic reload
 * handles (or is already handling): the customer sees a quick "Reloading…", not
 * an error page. lib/reportClientError skips these, so Website errors lists only
 * the failures a customer actually SAW — the reload did not help, or storage is
 * blocked so we could not safely reload.
 *
 * Order-independent: it gives the same answer whether the error page's report
 * runs before or after its useChunkErrorReload effect.
 */
export function chunkErrorWillRecover(error: unknown, now: number = Date.now()): boolean {
  return isChunkLoadError(error) && (reloadStarted || canAutoReload(now));
}

/** Test seam. */
export function resetChunkRecovery(): void {
  reloadStarted = false;
}

/** Full page reload — its own function so tests can observe it. */
export function reloadPage(): void {
  window.location.reload();
}
