/**
 * What happens when a phone notification is tapped. Pure (no Expo imports) so
 * the rules are tested in tests/push.test.ts:
 *
 *   - a tap is handled ONCE: the same notification reported twice (the live
 *     listener and the cold-start "last response" both fire) opens one screen;
 *   - the cold-start "last response" is remembered across launches by its id,
 *     so re-opening the app later does not jump back to an old notification;
 *   - its line is marked read (best effort) and the path is checked by routeFor.
 */
export type TapData = { id?: unknown; path?: unknown };
export type Tap = { identifier: string; data: TapData | null | undefined };

export type TapDeps = {
  /** Server-side "read" for the notification-centre line. */
  markRead: (id: string) => Promise<unknown>;
  /** Checked app path for a raw server path (routes.ts routeFor). */
  routeOf: (path: unknown) => string;
  navigate: (to: string) => void;
  /** Called after markRead settles, to refresh lists and the badge. */
  refresh?: () => void;
};

export function createTapHandler(deps: TapDeps) {
  const handled = new Set<string>();
  return function onTap(tap: Tap): boolean {
    if (!tap?.identifier || handled.has(tap.identifier)) return false;
    handled.add(tap.identifier);
    const data = tap.data ?? {};
    if (typeof data.id === 'string' && data.id) {
      deps.markRead(data.id).then(() => deps.refresh?.(), () => undefined);
    }
    deps.navigate(deps.routeOf(data.path));
    return true;
  };
}
