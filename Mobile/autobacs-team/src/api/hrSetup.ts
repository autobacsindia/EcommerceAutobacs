/**
 * The company's HR settings, shifts and work sites: "Attendance rules" and "Work sites &
 * settings" on the website, on the same /hr routes (HR and admin only on the server).
 * Every save carries the version on screen; the server refuses it if someone saved first.
 */
import { ApiError, type Http } from './http';
import type { Shift, WorkSite } from './types';

/** Only what HR changes from the panel. PF, ESI and tax rates stay with the accountant. */
export type HrSettings = {
  maxFaceAttempts: number; offlineMaxHours: number; gpsMaxAccuracyM: number; payday: number; compOffExpiryDays?: number;
  leaveHeadStep: boolean; includeIncentives: boolean; punchMovementCheck?: boolean; clockInReminder?: boolean; clockOutReminder?: boolean;
  alarmClockIn?: boolean; alarmClockOut?: boolean; alarmLeftArea?: boolean; alarmBreakOver?: boolean;
  alarmRepeatMinutes?: number; alarmRepeatTimes?: number; breaksPerDay?: number; breakMinutes?: number;
  earlyLeaveMaxMinutes?: number; earlyLeavePerMonth?: number;
  marksPerHalfDayLop: number; punctualityBonusPaise: number; punctualityFullMaxMarks: number; punctualityHalfMaxMarks: number;
  rev: number;
};
export type HrSettingsInput = Partial<Omit<HrSettings, 'rev'>>;
export type ShiftSetup = Shift & {
  id: string; graceMinutes: number; earlyGraceMinutes?: number; absentBelowMinutes?: number; halfDayMinMinutes?: number; isDefault: boolean; active: boolean; rev: number;
};
export type ShiftRulesInput = Partial<Pick<ShiftSetup, 'graceMinutes' | 'earlyGraceMinutes' | 'absentBelowMinutes' | 'halfDayMinMinutes'>>;
export type ShiftInput = Pick<ShiftSetup, 'name' | 'start' | 'end' | 'weeklyOff'>;
export type SiteSetup = WorkSite & { address: string; active: boolean; rev: number };
export type SiteInput = Pick<SiteSetup, 'name' | 'address' | 'lat' | 'lng' | 'radiusM'>;

export interface HrSetupApi {
  settings(): Promise<HrSettings>;
  saveSettings(rev: number, input: HrSettingsInput): Promise<HrSettings>;
  shifts(): Promise<ShiftSetup[]>;
  createShift(input: ShiftInput): Promise<ShiftSetup>;
  /** New times count from today; earlier days keep theirs. */
  saveShift(id: string, rev: number, input: ShiftRulesInput | (ShiftInput & { active?: boolean })): Promise<ShiftSetup>;
  sites(): Promise<SiteSetup[]>;
  createSite(input: SiteInput): Promise<SiteSetup>;
  saveSite(id: string, rev: number, input: SiteInput): Promise<SiteSetup>;
}

export function createHrSetupApi(http: Http): HrSetupApi {
  const enc = encodeURIComponent;
  return {
    settings: async () => (await http.get<{ settings: HrSettings }>('/hr/settings')).settings,
    saveSettings: async (rev, input) => (await http.patch<{ settings: HrSettings }>('/hr/settings', { ...input, rev, reason: '' })).settings,
    shifts: async () => (await http.get<{ items?: ShiftSetup[] }>('/hr/shifts?active=all&limit=50')).items ?? [],
    createShift: async (input) => (await http.post<{ shift: ShiftSetup }>('/hr/shifts', input)).shift,
    saveShift: async (id, rev, input) => (await http.patch<{ shift: ShiftSetup }>(`/hr/shifts/${enc(id)}`, { ...input, rev, reason: '' })).shift,
    sites: async () => (await http.get<{ items?: SiteSetup[] }>('/hr/sites?active=all&limit=50')).items ?? [],
    createSite: async (input) => (await http.post<{ site: SiteSetup }>('/hr/sites', input)).site,
    saveSite: async (id, rev, input) => (await http.patch<{ site: SiteSetup }>(`/hr/sites/${enc(id)}`, { ...input, rev })).site,
  };
}

/** Demo: made-up settings, kept in memory. */
export function createMockHrSetup(): HrSetupApi {
  const wait = () => new Promise((r) => setTimeout(r, 300));
  let settings: HrSettings = {
    maxFaceAttempts: 3, offlineMaxHours: 24, gpsMaxAccuracyM: 100, payday: 5, compOffExpiryDays: 60, leaveHeadStep: true, includeIncentives: false,
    marksPerHalfDayLop: 3, punctualityBonusPaise: 50000, punctualityFullMaxMarks: 2, punctualityHalfMaxMarks: 4, rev: 0,
  };
  const shifts: ShiftSetup[] = [{ id: 's1', name: 'Showroom', start: '10:00', end: '19:00', weeklyOff: [0], graceMinutes: 10, earlyGraceMinutes: 10, absentBelowMinutes: 120, halfDayMinMinutes: 270, isDefault: true, active: true, rev: 0 }];
  const sites: SiteSetup[] = [
    { id: 'w1', name: 'Main showroom', address: 'Demo Road, Kochi', lat: 9.9816, lng: 76.2999, radiusM: 150, active: true, rev: 0 },
    { id: 'w2', name: 'Old warehouse', address: '', lat: 9.99, lng: 76.31, radiusM: 200, active: false, rev: 0 },
  ];
  const next = <R extends { id: string; rev: number }>(list: R[], id: string, rev: number, input: object, what: string): R => {
    const row = list.find((x) => x.id === id);
    if (!row || row.rev !== rev) throw new ApiError(`This ${what} was changed by someone else. Reload and try again.`, 409);
    return { ...Object.assign(row, input, { rev: rev + 1 }) };
  };
  return {
    async settings() { await wait(); return settings; },
    async saveSettings(rev, input) {
      await wait();
      if (rev !== settings.rev) throw new ApiError('Settings were changed by someone else since you opened them. Reload and try again.', 409);
      settings = { ...settings, ...input, rev: rev + 1 };
      return settings;
    },
    async shifts() { await wait(); return shifts.map((s) => ({ ...s })); },
    async createShift(input) { await wait(); const s: ShiftSetup = { ...input, id: `s${shifts.length + 1}`, graceMinutes: 10, isDefault: false, active: true, rev: 0 }; shifts.push(s); return s; },
    async saveShift(id, rev, input) { await wait(); return next(shifts, id, rev, input, 'shift'); },
    async sites() { await wait(); return sites.map((s) => ({ ...s })); },
    async createSite(input) { await wait(); const s = { ...input, id: `w${sites.length + 1}`, active: true, rev: 0 }; sites.push(s); return s; },
    async saveSite(id, rev, input) { await wait(); return next(sites, id, rev, input, 'site'); },
  };
}
