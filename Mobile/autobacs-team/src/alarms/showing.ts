/** Which alarm is on screen, so a repeat ring or its banner does not open a second copy on top. */
let showing: string | null = null;

/** app/alarm.tsx calls this while it is the screen in front. Returns the clean-up. */
export function markAlarmShowing(kind: string): () => void {
  showing = kind;
  return () => {
    if (showing === kind) showing = null;
  };
}

/** Is this alarm (its route params) the one already in front? */
export function alarmShowing(to: unknown): boolean {
  const t = to as { pathname?: string; params?: { kind?: string } } | string | null;
  const [path, kind] = typeof t === 'string' ? [t.split('?')[0], /[?&]kind=([a-z_]+)/.exec(t)?.[1]] : [t?.pathname, t?.params?.kind];
  return showing !== null && path === '/alarm' && (kind ?? 'clock_in') === showing;
}
