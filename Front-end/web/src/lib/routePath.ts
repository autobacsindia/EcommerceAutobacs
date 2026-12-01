/**
 * The storefront path a component should reason about, from `usePathname()`.
 *
 * - Trailing slashes are dropped: next.config.ts sets `skipTrailingSlashRedirect`,
 *   so '/cart/' is served verbatim.
 * - '/index' is the home page. Vercel re-renders the ISR home page (app/page.tsx,
 *   `revalidate`) as '/index' — the cached HTML's router state reads ["", "index"] —
 *   so `usePathname()` on the server says '/index' while the browser says '/'.
 *   A plain `=== '/'` check then renders one thing on the server and another on
 *   the client; React cannot reconcile it and leaves the server's node orphaned
 *   (the frozen "--:--:--" Christmas strip on the live home page, 2026-12-01).
 */
export function normalizeRoutePath(pathname: string | null | undefined): string {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  return path === '/index' ? '/' : path;
}

export function isHomePath(pathname: string | null | undefined): boolean {
  return normalizeRoutePath(pathname) === '/';
}
