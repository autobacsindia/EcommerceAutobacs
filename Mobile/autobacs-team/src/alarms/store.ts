/**
 * The phone-side state the alarms share between the app and the background
 * work-site task (which runs with no React and no screen): the outbox of
 * answers, and the last known "am I clocked in?" context.
 */
import type { PunchState, WorkSite } from '../api/types';
import { fileStore } from '../punch/storage';
import { createOutbox } from './outbox';

export const outbox = createOutbox(fileStore);

/** What the background task needs to decide whether leaving the site is an alarm. */
export type AlarmContext = {
  employeeId: string;
  date: string;
  state: PunchState;
  leftAreaOn: boolean;
  sites: WorkSite[];
  /** The last left-site alarm (ms), so a walk along the edge rings once, not ten times. */
  lastExitAt?: number;
  /** The circles the phone is watching now (watchKey), so a refresh does not start the watch again. */
  watching?: string;
};

const CONTEXT_KEY = 'alarm-context.v1';

export const readContext = () => fileStore.read<AlarmContext>(CONTEXT_KEY);
export const writeContext = (c: AlarmContext | null) => fileStore.write(CONTEXT_KEY, c);
