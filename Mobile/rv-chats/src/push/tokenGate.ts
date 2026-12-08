/**
 * Stops the "new device token" listener from feeding itself.
 *
 * expo-notifications fires its token event EVERY time the device token is
 * read, not only when it changes (Android: PushTokenModule.getDevicePushTokenAsync
 * resolves and then calls onNewToken). Registering reads the token, so a
 * listener that simply registers again never stops: registered → event →
 * registered → … several times a second for as long as the app is open. That
 * loop flooded the server on the first builds with Firebase switched on
 * (2026-12-08).
 *
 * The gate remembers the last device token and lets an event through only when
 * the token really is a different one. Pure, so it is tested on its own.
 */
export type TokenGate = {
  /** Remember a token we read ourselves, so the event it causes is ignored. */
  note(token: unknown): void;
  /** True once per genuinely new token; false for the same one again, or for junk. */
  changed(token: unknown): boolean;
};

const text = (token: unknown): string | null => (typeof token === 'string' && token.length > 0 ? token : null);

export function createTokenGate(): TokenGate {
  let last: string | null = null;
  return {
    note(token) {
      const t = text(token);
      if (t) last = t;
    },
    changed(token) {
      const t = text(token);
      if (!t || t === last) return false;
      last = t;
      return true;
    },
  };
}
