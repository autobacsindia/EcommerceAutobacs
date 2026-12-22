/**
 * Weekly scorecard (RV web: /team/scorecard, /admin/scorecard) — GET /staff/scorecard.
 * Read only. The server decides whose cards come back: a member's own, a head's
 * team, the admin's every team (?team= narrows it).
 */
import type { Http } from './http';

/** One person's week, exactly as services/roleScorecardService.js serves it. */
export type ScoreCard = {
  userId: string;
  name: string;
  team: string;
  teamLabel: string;
  role: string;
  kind: 'seller' | 'support' | 'team';
  joinedOn: string | null;
  hotSoup: { late: number; inTime: number };
  tasks: { done: number; overdue: number | null };
  leads: { taken: number | null; followedUp: number; firstReplies: number; firstReplyOfficeMinutes: number | null } | null;
  whatsapp: { replies: number; avgOfficeMinutes: number | null } | null;
  quotes: { made: number; fromLeads: number; madeValue: number; won: number; wonValue: number } | null;
  orders: { paid: number; value: number } | null;
};
export type ScorecardPage = {
  scope: 'self' | 'team' | 'all';
  team: string | null;
  week: { start: string; end: string; current: boolean; previous: string | null; next: string | null };
  people: ScoreCard[];
  nextCursor: string | null;
};
export type ScorecardAsk = { week?: string; team?: string; cursor?: string | null };

export function scorecardPath({ week, team, cursor }: ScorecardAsk = {}): string {
  const qs = new URLSearchParams();
  if (week) qs.set('week', week);
  if (team) qs.set('team', team);
  if (cursor) qs.set('cursor', cursor);
  const s = qs.toString();
  return `/staff/scorecard${s ? `?${s}` : ''}`;
}

export interface ScorecardApi { week(ask?: ScorecardAsk): Promise<ScorecardPage> }

export function createScorecardApi(http: Http): ScorecardApi {
  return { week: (ask) => http.get<ScorecardPage>(scorecardPath(ask)) };
}

/** Demo (EXPO_PUBLIC_WS_MOCK=1): two made-up people, two weeks. */
export function createMockScorecardApi(): ScorecardApi {
  return {
    async week({ week, team } = {}) {
      await new Promise((r) => setTimeout(r, 250));
      const last = week === '2026-12-14';
      const people: ScoreCard[] = [
        {
          userId: 'd1', name: 'Asha Demo', team: 'sales', teamLabel: 'GTM', role: 'Sales executive', kind: 'seller', joinedOn: null,
          hotSoup: { late: last ? 0 : 1, inTime: 4 }, tasks: { done: 6, overdue: last ? null : 2 },
          leads: { taken: 9, followedUp: 14, firstReplies: 3, firstReplyOfficeMinutes: 95 },
          whatsapp: { replies: 22, avgOfficeMinutes: 12 },
          quotes: { made: 5, fromLeads: 2, madeValue: 148500, won: 2, wonValue: 61200 }, orders: { paid: 3, value: 74250 },
        },
        {
          userId: 'd2', name: 'Kiran Demo', team: 'operations', teamLabel: 'Operations', role: 'Team member', kind: 'team', joinedOn: '2026-12-15',
          hotSoup: { late: 0, inTime: 1 }, tasks: { done: 3, overdue: last ? null : 0 }, leads: null, whatsapp: null, quotes: null, orders: null,
        },
      ];
      return {
        scope: 'all', team: team || null, nextCursor: null,
        week: last
          ? { start: '2026-12-14', end: '2026-12-20', current: false, previous: null, next: '2026-12-21' }
          : { start: '2026-12-21', end: '2026-12-27', current: true, previous: '2026-12-14', next: null },
        people: people.filter((p) => !team || p.team === team),
      };
    },
  };
}
