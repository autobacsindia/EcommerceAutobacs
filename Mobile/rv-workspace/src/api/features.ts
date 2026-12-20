/**
 * Feature switches (Developer head):
 *   GET   /features/manage              Developer head or admin — every app's switches
 *   PATCH /features/manage/:app/:key    Developer head only — { enabled, confirm? }
 * The server enforces both; a 403 here means the account may not.
 */
import { http } from './client';
import type { FeatureApp } from '../lib/featureSwitches';

export const featureSwitchesApi = {
  list: async (): Promise<FeatureApp[]> => (await http.get<{ apps: FeatureApp[] }>('/features/manage')).apps ?? [],
  set: (app: string, key: string, enabled: boolean, confirm?: string) =>
    http.patch<{ app: string; key: string; enabled: boolean; changed: boolean }>(
      `/features/manage/${encodeURIComponent(app)}/${encodeURIComponent(key)}`,
      confirm ? { enabled, confirm } : { enabled },
    ),
};
