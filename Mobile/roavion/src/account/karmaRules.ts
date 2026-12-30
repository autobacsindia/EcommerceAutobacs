/**
 * Karma Points history — the app twin of the website's
 * components/profile/KarmaCard.tsx. Read-only: points are earned and spent only
 * inside the server's order pricing (services/karmaService.js).
 */

export const KARMA_HISTORY_PAGE = 20;

export type KarmaEntryType = 'earn' | 'redeem' | 'reverse' | 'expire' | 'adjust';

export interface KarmaEntry {
  id: string;
  type: KarmaEntryType | string;
  /** Signed: + earned, − spent / taken back. */
  points: number;
  balanceAfter: number;
  description: string;
  at: string;
}

export interface KarmaHistoryPage {
  entries: KarmaEntry[];
  page: number;
  hasNext: boolean;
}

/** Same words as the website. */
export const KARMA_TYPE_LABEL: Record<string, string> = {
  earn: 'Earned', redeem: 'Redeemed', reverse: 'Reversed', expire: 'Expired', adjust: 'Adjusted',
};

export const karmaTypeLabel = (type: string): string => KARMA_TYPE_LABEL[type] ?? 'Updated';

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function toKarmaEntry(raw: unknown): KarmaEntry | null {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const id = r && (typeof r._id === 'string' ? r._id : typeof r.id === 'string' ? r.id : '');
  if (!r || !id) return null;
  return {
    id,
    type: typeof r.type === 'string' ? r.type : '',
    points: Math.trunc(num(r.points)),
    balanceAfter: Math.trunc(num(r.balanceAfter)),
    description: typeof r.description === 'string' ? r.description.trim() : '',
    at: typeof r.createdAt === 'string' ? r.createdAt : '',
  };
}

/** GET /loyalty/history → one page. `pages` is the server's page count. */
export function toKarmaHistoryPage(res: { entries?: unknown[]; page?: number; pages?: number } | null | undefined, page: number): KarmaHistoryPage {
  const entries = (res?.entries ?? []).map(toKarmaEntry).filter((e): e is KarmaEntry => e !== null);
  const pages = num(res?.pages);
  return { entries, page, hasNext: page < pages && entries.length > 0 };
}

/** "1,28,450 pts": points written the way the app writes rupees. */
export const pts = (n: number): string => `${n.toLocaleString('en-IN')} pts`;

/** "+120 pts" / "−40 pts". */
export function signedPoints(points: number): string {
  if (points > 0) return `+${pts(points)}`;
  if (points < 0) return `−${pts(Math.abs(points))}`;
  return '0 pts';
}

/** What a balance is worth in rupees (display only; the server prices every order). */
export function karmaValue(balance: number, pointValue: number): number {
  if (!Number.isFinite(balance) || !Number.isFinite(pointValue) || balance <= 0 || pointValue <= 0) return 0;
  return Math.floor(balance * pointValue * 100) / 100;
}
