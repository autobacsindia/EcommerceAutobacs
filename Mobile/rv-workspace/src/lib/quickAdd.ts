/**
 * Quick-add with natural dates, Todoist-style: "Call Arjun tomorrow 5pm !high"
 * → title "Call Arjun", due tomorrow 17:00, priority high. Pure and IST-based
 * (the server's due dates are IST calendar days) — tests/quickAdd.test.ts.
 *
 * Understood (case-insensitive, anywhere in the text):
 *   dates     today · tod · tomorrow · tmrw · tmr · day after tomorrow
 *             mon…sun / monday…sunday (the next one; today counts) · next mon… (a week later)
 *             next week (next Monday) · in 3 days · in 2 weeks · 5 dec · dec 5 · 5/12 (day/month)
 *   time      5pm · 5:30 pm · 17:00 · at 5 (a bare "at N" means N am if 7–11, else pm)
 *   priority  !urgent · !high · !low · !! (urgent) · !1 urgent · !2 high · !3 normal · !4 low
 * Anything not understood stays in the title. A past "5 dec" means next year.
 */
import { addDays } from './dates';

export type Priority = 'urgent' | 'high' | 'normal' | 'low';
export type QuickAdd = { title: string; dueOn: string | null; dueTime: string | null; priority: Priority | null };

const SHORT_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const dayIndex = (word: string) => SHORT_DAYS.indexOf(word.slice(0, 3).toLowerCase());
const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase());
const pad = (n: number) => String(n).padStart(2, '0');

function realDate(y: number, m: number, d: number): string | null {
  const s = `${y}-${pad(m + 1)}-${pad(d)}`;
  const dt = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === s ? s : null;
}

/** A day-of-month + month → the next such date on or after today. */
function nextDate(today: string, m: number, d: number): string | null {
  const y = Number(today.slice(0, 4));
  const thisYear = realDate(y, m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return realDate(y + 1, m, d);
}

type Rule = { re: RegExp; date?: (m: RegExpExecArray, today: string) => string | null; time?: (m: RegExpExecArray) => string | null; priority?: (m: RegExpExecArray) => Priority | null };

function clock(h: number, min: number, ap?: string): string | null {
  let hh = h;
  if (ap) {
    if (h < 1 || h > 12) return null;
    hh = (h % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0);
  }
  if (hh > 23 || min > 59) return null;
  return `${pad(hh)}:${pad(min)}`;
}

const PRIORITY_WORDS: Record<string, Priority> = { urgent: 'urgent', high: 'high', low: 'low', normal: 'normal', '1': 'urgent', '2': 'high', '3': 'normal', '4': 'low' };

// Order matters: longer phrases first so "day after tomorrow" never reads as "tomorrow".
const RULES: Rule[] = [
  { re: /\bday after tomorrow\b/i, date: (_m, t) => addDays(t, 2) },
  { re: /\b(?:today|tod)\b/i, date: (_m, t) => t },
  { re: /\b(?:tomorrow|tmrw|tmr)\b/i, date: (_m, t) => addDays(t, 1) },
  { re: /\bnext week\b/i, date: (_m, t) => addDays(t, ((8 - weekdayOf(t)) % 7) || 7) },
  { re: /\bin (\d{1,3}) (day|days|week|weeks)\b/i, date: (m, t) => addDays(t, Number(m[1]) * (m[2].toLowerCase().startsWith('week') ? 7 : 1)) },
  { re: new RegExp(`\\bnext ${DAY_RE}\\b`, 'i'), date: (m, t) => addDays(t, ((dayIndex(m[1]) - weekdayOf(t) + 7) % 7) + 7) },
  { re: new RegExp(`\\b(?:on )?${DAY_RE}\\b`, 'i'), date: (m, t) => addDays(t, (dayIndex(m[1]) - weekdayOf(t) + 7) % 7) },
  { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH_RE}\\b`, 'i'), date: (m, t) => nextDate(t, monthIndex(m[2]), Number(m[1])) },
  { re: new RegExp(`\\b${MONTH_RE} (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'), date: (m, t) => nextDate(t, monthIndex(m[1]), Number(m[2])) },
  { re: /\b(\d{1,2})\/(\d{1,2})\b/, date: (m, t) => nextDate(t, Number(m[2]) - 1, Number(m[1])) },
  { re: /\b(?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/i, time: (m) => clock(Number(m[1]), Number(m[2] || 0), m[3]) },
  { re: /\b(?:at )?([01]?\d|2[0-3]):([0-5]\d)\b/, time: (m) => clock(Number(m[1]), Number(m[2])) },
  { re: /\bat (\d{1,2})\b/i, time: (m) => { const h = Number(m[1]); return h >= 1 && h <= 12 ? clock(h, 0, h >= 7 && h <= 11 ? 'am' : 'pm') : null; } },
  { re: /(?:^|\s)!(urgent|high|low|normal|[1-4])\b/i, priority: (m) => PRIORITY_WORDS[m[1].toLowerCase()] ?? null },
  { re: /(?:^|\s)!!(?=\s|$)/, priority: () => 'urgent' },
];

export function parseQuickAdd(text: string, today: string): QuickAdd {
  let rest = ` ${text} `;
  const out: QuickAdd = { title: '', dueOn: null, dueTime: null, priority: null };
  for (const rule of RULES) {
    if ((rule.date && out.dueOn) || (rule.time && out.dueTime) || (rule.priority && out.priority)) continue;
    const m = rule.re.exec(rest);
    if (!m) continue;
    const value = rule.date ? rule.date(m, today) : rule.time ? rule.time(m) : rule.priority!(m);
    if (!value) continue;
    if (rule.date) out.dueOn = value;
    else if (rule.time) out.dueTime = value;
    else out.priority = value as Priority;
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
  }
  out.title = rest.replace(/\s+/g, ' ').trim().replace(/[\s,;-]+$/, '');
  // A time on its own means today.
  if (out.dueTime && !out.dueOn) out.dueOn = today;
  return out;
}
