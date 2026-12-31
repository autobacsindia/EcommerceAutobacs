/** Office hours in force from an India day on, 'HH:MM' in 24-hour form. */
export type OfficeHoursLine = { from: string; start: string; end: string };

/** The line in force on an India day ('YYYY-MM-DD'). */
export const hoursOn = (lines: OfficeHoursLine[], day: string) => lines.filter((l) => l.from <= day).pop();

/** '09:00' → "9 am", '17:30' → "5:30 pm". */
export function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** "9 am – 5 pm" */
export const hoursText = (h: OfficeHoursLine) => `${clockText(h.start)} – ${clockText(h.end)}`;
