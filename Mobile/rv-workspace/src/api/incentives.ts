/**
 * Everyone's Roav Points, read only (RV web: /team/roav-points/all). The server
 * allows the Accounts team and the admin only (services/incentives/access.js
 * everyoneViewer); anyone else gets 403.
 *
 *   GET /incentives/entries?from=&to=&person=&status=&cursor=    every ledger entry, newest first (keyset)
 *   GET /incentives/entries/totals?from=&to=&person=&status=     totals over the WHOLE filter
 *   GET /incentives/months/:month                                the month's statements, ranked
 *   GET /incentives/people/:earnerKey/rows?month=&cursor=        the rows behind one person's statement (keyset)
 *
 * Nothing here writes: locking, approving and re-opening a month are the
 * admin's, on RV web.
 */
import type { Http } from './http';
import { entryQuery, type EntriesTotals, type EntryFilters, type IncentiveEntry, type LedgerRow, type MonthView } from '../lib/roavAll';

const enc = encodeURIComponent;

export type { EntriesTotals, EntryFilters, IncentiveEntry, LedgerRow, MonthView, Statement } from '../lib/roavAll';
export type EntriesPage = { entries: IncentiveEntry[]; nextCursor: string | null };
export type StatementRows = { rows: LedgerRow[]; nextCursor: string | null };

/** Exported for tests: the exact paths. */
export const incentivePaths = {
  entries: (f: EntryFilters, cursor: string | null) => `/incentives/entries?${entryQuery(f, cursor)}`,
  totals: (f: EntryFilters) => `/incentives/entries/totals?${entryQuery(f)}`,
  month: (month: string) => `/incentives/months/${enc(month)}`,
  rows: (earnerKey: string, month: string, cursor: string | null) =>
    `/incentives/people/${enc(earnerKey)}/rows?month=${enc(month)}${cursor ? `&cursor=${enc(cursor)}` : ''}`,
};

export interface IncentivesApi {
  entries(filters: EntryFilters, cursor: string | null): Promise<EntriesPage>;
  entriesTotals(filters: EntryFilters): Promise<EntriesTotals>;
  month(month: string): Promise<MonthView>;
  statementRows(earnerKey: string, month: string, cursor: string | null): Promise<StatementRows>;
}

export function createIncentivesApi(http: Http): IncentivesApi {
  return {
    async entries(filters, cursor) {
      const r = await http.get<Partial<EntriesPage>>(incentivePaths.entries(filters, cursor));
      return { entries: r.entries ?? [], nextCursor: r.nextCursor ?? null };
    },
    async entriesTotals(filters) {
      const r = await http.get<EntriesTotals>(incentivePaths.totals(filters));
      return { ...r, byPerson: r.byPerson ?? [], people: r.people ?? [] };
    },
    async month(month) {
      const r = await http.get<MonthView>(incentivePaths.month(month));
      return { ...r, statements: r.statements ?? [], history: r.history ?? [], champion: r.champion ?? null };
    },
    async statementRows(earnerKey, month, cursor) {
      const r = await http.get<Partial<StatementRows>>(incentivePaths.rows(earnerKey, month, cursor));
      return { rows: r.rows ?? [], nextCursor: r.nextCursor ?? null };
    },
  };
}
