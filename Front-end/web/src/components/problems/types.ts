import type { TaskFile } from '@/components/tasks/types';

export type ProblemStatus = 'open' | 'trying' | 'resolved';
export type ProblemOutcome = 'worked' | 'partly' | 'failed';
export type ProblemTab = 'mine' | 'solved' | 'all';
export type ProblemSort = 'newest' | 'oldest' | 'updated';

type Option<T extends string = string> = { value: T; label: string };

export type ProblemMeta = {
  tabs: ProblemTab[];
  statuses: Option<ProblemStatus>[];
  outcomes: Option<ProblemOutcome>[];
  teams: Option[];
  isAdmin: boolean;
  /** The team this person heads, or null: a head also sees their team's open problems. */
  headOf: string | null;
  limits: { title: number; text: number; files: number; filesPerUpload: number };
};

/** A list row. */
export type ProblemRow = {
  id: string;
  title: string;
  status: ProblemStatus;
  statusLabel: string;
  by: string;
  byId: string;
  mine: boolean;
  team: string | null;
  teamLabel: string;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  timeToResolveMs: number | null;
  canEdit: boolean;
  resolutionPreview?: string;
};

export type ProblemAttempt = { id: string; text: string; outcome: ProblemOutcome; outcomeLabel: string; by: string; at: string };

export type Problem = ProblemRow & {
  description: string;
  resolution: string;
  attempts: ProblemAttempt[];
  files: TaskFile[];
  reopenedAt: string | null;
};

export type ProblemPage = { problems: ProblemRow[]; nextCursor: string | null };

export type ProblemFilters = {
  tab: ProblemTab; status: string; team: string; from: string; to: string; q: string; sort: ProblemSort;
};

export const STATUS_STYLE: Record<ProblemStatus, string> = {
  open: 'bg-red-50 text-red-700 ring-red-200',
  trying: 'bg-amber-50 text-amber-800 ring-amber-200',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

export const OUTCOME_STYLE: Record<ProblemOutcome, string> = {
  worked: 'bg-emerald-50 text-emerald-700',
  partly: 'bg-amber-50 text-amber-800',
  failed: 'bg-gray-100 text-gray-700',
};

/** "3 days", "5 hours", "under an hour" — how long a problem took to solve. */
export function durationLabel(ms: number | null | undefined): string {
  if (ms == null) return '';
  const hours = ms / 3_600_000;
  if (hours < 1) return 'under an hour';
  if (hours < 24) { const h = Math.round(hours); return `${h} hour${h === 1 ? '' : 's'}`; }
  const d = Math.round(hours / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

/** A fresh id for one report, so a double-tapped "Report" saves once. */
export const newProblemClientId = () => `problem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
