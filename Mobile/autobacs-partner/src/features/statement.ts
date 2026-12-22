/** Months for the payment statement (India time). Plain logic, tested without a phone. */
import { istToday } from './stockReport.ts';

export const thisMonth = (now = new Date()) => istToday(now).slice(0, 7);

export function stepMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

export const monthLabel = (month: string) =>
  `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
