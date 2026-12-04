/**
 * What this phone's push set-up looks like right now, for the settings card
 * and the Me tab. Set by registerForPush (usePush.ts); a tiny store so screens
 * re-render when it changes. Pure — tested in tests/pushStatus.test.ts.
 *
 *   unknown      not checked yet this launch
 *   ready        permission given and this phone's token is on the server
 *   off          the person said no (or has not been asked yet)
 *   no-service   allowed, but this build has no push service (no Firebase
 *                file on Android / no EAS project id) — the notification
 *                centre still works, the phone just does not ring
 *   offline      allowed, token known, but the server could not be told yet
 *                (retried next time the app comes to the front)
 *   unsupported  web preview or demo data: there is no push here
 */
export type PushStatus = 'unknown' | 'ready' | 'off' | 'no-service' | 'offline' | 'unsupported';

type Listener = (s: PushStatus) => void;

let current: PushStatus = 'unknown';
const listeners = new Set<Listener>();

export const pushStatus = {
  get: (): PushStatus => current,
  set(next: PushStatus): void {
    if (next === current) return;
    current = next;
    listeners.forEach((l) => l(next));
  },
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
  /** Tests only. */
  reset(): void { current = 'unknown'; listeners.clear(); },
};

/**
 * Sort a failure from getExpoPushTokenAsync: Android without Firebase config
 * (or iOS without APNs) cannot make a token at all — that is the build, not
 * the network, and retrying will not help.
 */
export function classifyTokenError(err: unknown): Extract<PushStatus, 'no-service' | 'offline'> {
  const msg = String((err as { message?: unknown })?.message ?? err ?? '').toLowerCase();
  if (/firebase|fcm|google-services|default firebaseapp|aps-environment|apns|entitlement|projectid/.test(msg)) return 'no-service';
  return 'offline';
}

/** Short, plain words for each state (settings card). */
export function describePush(s: PushStatus): { on: boolean; title: string; hint: string } {
  switch (s) {
    case 'ready': return { on: true, title: 'Notifications are on', hint: 'New work, mentions and reminders reach this phone.' };
    case 'offline': return { on: true, title: 'Notifications are on', hint: 'Could not reach the server to link this phone. It will try again when you open the app.' };
    case 'no-service': return { on: false, title: 'Phone alerts not set up in this version', hint: 'Everything still shows in Notifications here. A later app update turns on alerts.' };
    case 'unsupported': return { on: false, title: 'Notifications need the app on a phone', hint: 'This preview cannot receive them. Everything still shows in Notifications.' };
    case 'off': return { on: false, title: 'Notifications are off on this phone', hint: 'Allow them so you hear about new work straight away.' };
    default: return { on: false, title: 'Checking notifications…', hint: '' };
  }
}
