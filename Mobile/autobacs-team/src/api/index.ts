/**
 * The API the screens import. EXPO_PUBLIC_TEAM_MOCK=1 swaps in demo data (dev
 * previews only; the app shows a DEMO DATA ribbon). Production builds never set it.
 */
import { Platform } from 'react-native';
import { createHrApi, type HrApi } from './hr';
import { createMockApi } from './mock';
import { createCalendarApi, type CalendarApi } from './calendar';
import { createMockCalendar } from './calendarMock';
import { createCareersApi, createMockCareers, type CareersApi } from './careers';
import { createStaffAdminApi, type StaffAdminApi } from './staffAdmin';
import { createMockStaffAdmin } from './staffAdminMock';
import { createControlApi, createMockControl, type ControlApi } from './control';
import { createExitsApi, createMockExits, type ExitsApi } from './exits';
import { createMockOfficeHoursApi, createOfficeHoursApi, type OfficeHoursApi } from './officeHours';
import { createHrSetupApi, createMockHrSetup, type HrSetupApi } from './hrSetup';
import { createLeaveSetupApi, createMockLeaveSetup, type LeaveSetupApi } from './leaveSetup';
import { createMockPayroll, createPayrollApi, type PayrollApi } from './payroll';
import type { EmployeeInput } from './types';
import { downloadToCache, readFileBytes } from '../punch/storage';

export const IS_MOCK = process.env.EXPO_PUBLIC_TEAM_MOCK === '1';

function realApi(): HrApi {
  // Imported lazily so the demo build needs no API URL.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { http, API_URL } = require('./client') as typeof import('./client');
  return createHrApi({ http, isWeb: Platform.OS === 'web', readFile: readFileBytes, downloadPdf: downloadToCache, baseUrl: API_URL });
}

export const api: HrApi = IS_MOCK ? createMockApi() : realApi();

function realCalendar(): CalendarApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createCalendarApi((require('./client') as typeof import('./client')).http);
}
export const calendarApi: CalendarApi = IS_MOCK ? createMockCalendar() : realCalendar();

function realStaffAdmin(): StaffAdminApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { http } = require('./client') as typeof import('./client');
  return createStaffAdminApi({ http, isWeb: Platform.OS === 'web', readFile: readFileBytes });
}
/** What HR does for other people. The demo shares one set of made-up people with `api`. */
export const staffAdminApi: StaffAdminApi = IS_MOCK ? createMockStaffAdmin(api) : realStaffAdmin();

function realCareers(): CareersApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createCareersApi((require('./client') as typeof import('./client')).http);
}
export const careersApi: CareersApi = IS_MOCK ? createMockCareers() : realCareers();

function realLeaveSetup(): LeaveSetupApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createLeaveSetupApi((require('./client') as typeof import('./client')).http);
}
export const leaveSetupApi: LeaveSetupApi = IS_MOCK ? createMockLeaveSetup() : realLeaveSetup();

function realExits(): ExitsApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createExitsApi((require('./client') as typeof import('./client')).http);
}
export const exitsApi: ExitsApi = IS_MOCK ? createMockExits((id, change) => staffAdminApi.updateEmployee(id, 1, change as EmployeeInput)) : realExits();

function realControl(): ControlApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createControlApi((require('./client') as typeof import('./client')).http);
}
/** Logins, day corrections, alerts, several people at once. */
export const controlApi: ControlApi = IS_MOCK
  ? createMockControl({ person: (id, change) => staffAdminApi.updateEmployee(id, 1, change as EmployeeInput), day: (id, date) => api.attendanceDay(date, id) })
  : realControl();

function realPayroll(): PayrollApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createPayrollApi((require('./client') as typeof import('./client')).http);
}
export const payrollApi: PayrollApi = IS_MOCK ? createMockPayroll() : realPayroll();

function realHrSetup(): HrSetupApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createHrSetupApi((require('./client') as typeof import('./client')).http);
}
function realOfficeHours(): OfficeHoursApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createOfficeHoursApi((require('./client') as typeof import('./client')).http);
}
export const officeHoursApi: OfficeHoursApi = IS_MOCK ? createMockOfficeHoursApi() : realOfficeHours();
export const hrSetupApi: HrSetupApi = IS_MOCK ? createMockHrSetup() : realHrSetup();

/** Can the server be reached right now? (The offline banner's re-check.) */
export function pingApi(): Promise<boolean> {
  if (IS_MOCK) return Promise.resolve(true);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { http } = require('./client') as typeof import('./client');
  return http.ping();
}

export { ApiError, errorMessage, errorRef } from './http';
export type * from './types';
