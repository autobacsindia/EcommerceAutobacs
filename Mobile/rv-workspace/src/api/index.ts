/**
 * The API the screens import. EXPO_PUBLIC_WS_MOCK=1 swaps in demo data (dev
 * previews only; the app shows a DEMO DATA ribbon). Builds never set it.
 */
import { Platform } from 'react-native';
import { createLeadsApi, type LeadsApi } from './leads';
import { createMockLeadsApi, createMockOrdersApi, createMockStaffApi } from './mock';
import { createOrdersApi, type OrdersApi } from './orders';
import { createStaffApi, type StaffApi } from './staff';
import { createTasksApi, type TasksApi } from './tasks';
import { createMockTasksApi } from './tasksMock';
import { downloadToCache } from '../files/download';

export const IS_MOCK = process.env.EXPO_PUBLIC_WS_MOCK === '1';

type Real = { http: import('./http').Http; API_URL: string };
/** Imported lazily so the demo build needs no API URL. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const real = (): Real => require('./client') as typeof import('./client');

export const staffApi: StaffApi = IS_MOCK ? createMockStaffApi() : createStaffApi(real().http);
export const ordersApi: OrdersApi = IS_MOCK ? createMockOrdersApi() : createOrdersApi(real().http);
export const leadsApi: LeadsApi = IS_MOCK ? createMockLeadsApi() : createLeadsApi(real().http);

/** The panel's own tasks and jobs (/staff/tasks), with the app's login. */
export const tasksApi: TasksApi = IS_MOCK
  ? createMockTasksApi()
  : createTasksApi({ http: real().http, isWeb: Platform.OS === 'web', downloadPdf: downloadToCache, baseUrl: real().API_URL });

export { ApiError, errorMessage } from './http';
export type * from './types';
export type * from './tasks';
export type { OrderList } from './orders';
export type { LeadView, FollowUpInput } from './leads';
