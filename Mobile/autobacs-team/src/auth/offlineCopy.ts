/**
 * Opening the app with no signal used to stop at "Could not load your details",
 * so nobody could clock in or answer an alarm. The phone keeps who is signed in
 * (name and team only, no bank, phone or address) and the last attendance
 * status, uses them only when the server cannot be reached, and deletes both on
 * sign-out. The server still checks every clock-in.
 */
import { ApiError } from '../api/http';
import type { AttendanceStatus, Employee } from '../api/types';
import { statusForNow } from '../punch/dayClock';
import type { JsonStore } from '../punch/queue';

const ME = 'offline-me.v1';
const STATUS = 'offline-status.v1';

/** `offlineCopy` = from the phone, not the server: fetch again as soon as there is signal. */
export type KnownEmployee = Employee & { offlineCopy?: boolean };

export function createOfflineCopy(store: JsonStore, now: () => number = Date.now) {
  const quiet = (p: Promise<void>) => p.catch(() => undefined); // a full disk must not break the screen
  const saveStatus = (s: AttendanceStatus) => quiet(store.write(STATUS, s));
  return {
    async employee(load: () => Promise<Employee>): Promise<KnownEmployee> {
      try {
        const e = await load();
        const { id, employeeCode, status, name, designation, team, joinDate } = e;
        await quiet(store.write(ME, { id, employeeCode, status, name, designation, team, joinDate }));
        return e;
      } catch (err) {
        const saved = err instanceof ApiError && err.offline ? await store.read<Employee>(ME) : null;
        if (!saved?.id) throw err;
        return { ...saved, offlineCopy: true };
      }
    },
    /** `onScreen` = there is already a status to show; it is newer than the saved one. */
    async status(load: () => Promise<AttendanceStatus>, onScreen: boolean): Promise<AttendanceStatus> {
      try {
        const s = await load();
        await saveStatus(s);
        return s;
      } catch (err) {
        const saved = !onScreen && err instanceof ApiError && err.offline ? await store.read<AttendanceStatus>(STATUS) : null;
        if (!saved?.date || !saved.today) throw err;
        return statusForNow(saved, now());
      }
    },
    saveStatus,
    async clear(): Promise<void> {
      await quiet(store.write(ME, null));
      await quiet(store.write(STATUS, null));
    },
  };
}
