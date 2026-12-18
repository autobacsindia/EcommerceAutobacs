/**
 * TanStack Query's "refetch on focus" listens to the browser's window focus,
 * which a phone never fires. Tell it when the app comes back to the
 * foreground instead, so Home, Products, Payments and the account status
 * (waiting for review → approved) refresh without a pull-down.
 *
 * Pure wiring with the two pieces passed in, so tests/appFocus.test.ts covers it.
 */
type AppStateLike = { addEventListener(type: 'change', fn: (state: string) => void): { remove(): void } };
type FocusManagerLike = { setEventListener(setup: (setFocused: (focused?: boolean) => void) => () => void): void };

export function wireAppFocus(focusManager: FocusManagerLike, appState: AppStateLike): void {
  focusManager.setEventListener((setFocused) => {
    const sub = appState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => sub.remove();
  });
}
