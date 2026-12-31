/**
 * "Next follow-up by" choices, in India time whatever the device's clock zone.
 * The server moves any time outside office hours to the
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
export function nextChoices(now: Date = new Date(), closing = '17:00'): NextChoice[] {
  const out: NextChoice[] = [{ key: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60_000) }];
  // An hour before closing: a deadline at closing time would move to tomorrow's opening.
  const evening = Number(closing.slice(0, 2)) - 1;
  if (istHour(now) < evening - 1) out.push({ key: 'evening', label: `This evening (${evening - 12} pm)`, at: istAt(now, 0, evening) });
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
