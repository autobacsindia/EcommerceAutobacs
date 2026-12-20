/**
 * Karma Points: the customer's balance and the shop's redemption rules.
 * Read-only. Spending points happens only inside the server's order pricing.
 */
import { api } from './client';
import { KARMA_HISTORY_PAGE, toKarmaHistoryPage, type KarmaHistoryPage } from '../account/karmaRules';

export type { KarmaEntry, KarmaHistoryPage } from '../account/karmaRules';

export interface Karma {
  balance: number;
  enabled: boolean;
  /** Rupees one point is worth. */
  pointValue: number;
  minRedeemPoints: number;
  redeemMaxPercent: number;
}

export async function fetchKarma(signal?: AbortSignal): Promise<Karma> {
  const res = await api.get<{
    balance?: number;
    config?: { enabled?: boolean; pointValueInRupees?: number; minRedeemPoints?: number; redeemMaxPercent?: number };
  }>('/loyalty/me', signal);
  return {
    balance: Math.max(0, Math.floor(res.balance ?? 0)),
    enabled: res.config?.enabled === true,
    pointValue: res.config?.pointValueInRupees ?? 0,
    minRedeemPoints: res.config?.minRedeemPoints ?? 0,
    redeemMaxPercent: res.config?.redeemMaxPercent ?? 0,
  };
}

/** One page of the customer's Karma history, newest first (GET /loyalty/history). */
export async function fetchKarmaHistory(page: number, signal?: AbortSignal): Promise<KarmaHistoryPage> {
  const res = await api.get<{ entries?: unknown[]; page?: number; pages?: number }>(
    `/loyalty/history?page=${page}&limit=${KARMA_HISTORY_PAGE}`,
    signal,
  );
  return toKarmaHistoryPage(res, page);
}
