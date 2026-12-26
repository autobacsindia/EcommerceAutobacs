/** The attendance status every screen shares (['status']), with the phone's copy when there is no signal. */
import type { QueryClient } from '@tanstack/react-query';
import { api, type AttendanceStatus, type PunchResult } from '../api';
import { createOfflineCopy } from '../auth/offlineCopy';
import { addPunches } from './dayClock';
import { fileStore } from './storage';

export const STATUS_KEY = ['status'] as const;
export const offlineCopy = createOfflineCopy(fileStore);

export const readStatus = ({ client }: { client: QueryClient }) =>
  offlineCopy.status(() => api.status(), client.getQueryData(STATUS_KEY) !== undefined);

/** Show what the server has just recorded at once: the fresh status takes a moment, and may fail. */
export function applyPunch(qc: QueryClient, r: PunchResult): void {
  const next = qc.setQueryData<AttendanceStatus>(STATUS_KEY, (s) => s && addPunches(s, [r.punch], r.day));
  if (next) void offlineCopy.saveStatus(next);
}
