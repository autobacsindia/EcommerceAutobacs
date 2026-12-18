/**
 * "Next follow-up by" choices, in India time whatever the device's clock zone.
 * The server moves any time outside office hours (10 am – 6 pm, Mon – Sat) to the
 * next opening, so these only need to be sensible, not exact.
 */
const IST_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight India time of the day `now` falls on, as a real moment. */
const istMidnight = (now: Date) => now.getTime() - ((now.getTime() + IST_MS) % DAY_MS);
const istHour = (now: Date) => ((now.getTime() + IST_MS) % DAY_MS) / 3_600_000;

/** `days` from today, at hour:minute India time. */
export const istAt = (now: Date, days: number, hour: number, minute = 0) => new Date(istMidnight(now) + days * DAY_MS + (hour * 60 + minute) * 60_000);

export type NextChoice = { key: string; label: string; at: Date };

/**
 * The follow-up steps (owner 2026-12-18): 1 hour, the next day, day 3, day 7, day 15,
 * then won or lost. Each is a quick choice, so every level is one tap away; "this
 * evening" stays for a same-day call back.
 */
export function nextChoices(now: Date = new Date()): NextChoice[] {
  const out: NextChoice[] = [{ key: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60_000) }];
  // 5 pm, not 6: the office closes at 6 pm, so a 6 pm deadline would move to tomorrow 10 am.
  if (istHour(now) < 16) out.push({ key: 'evening', label: 'This evening (5 pm)', at: istAt(now, 0, 17) });
  out.push({ key: 'tomorrow', label: 'Tomorrow 11 am', at: istAt(now, 1, 11) });
  out.push({ key: 'three', label: 'In 3 days', at: istAt(now, 3, 11) });
  out.push({ key: 'seven', label: 'In 7 days', at: istAt(now, 7, 11) });
  out.push({ key: 'fifteen', label: 'In 15 days', at: istAt(now, 15, 11) });
  return out;
}

/** A Date → the value of an <input type="datetime-local"> showing India time. */
export const toIstInput = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 16);

/** An <input type="datetime-local"> value read as India time → ISO, or '' when empty/invalid. */
export function fromIstInput(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return '';
  const d = new Date(`${value}:00+05:30`);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
