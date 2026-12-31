/** The company's office hours by date — GET /staff/office-hours. Read only. */
import type { Http } from './http';
import type { OfficeHoursLine } from '../lib/officeHours';

export interface OfficeHoursApi { list(): Promise<OfficeHoursLine[]> }

export function createOfficeHoursApi(http: Http): OfficeHoursApi {
  return { list: async () => (await http.get<{ officeHours?: OfficeHoursLine[] }>('/staff/office-hours')).officeHours ?? [] };
}

export const createMockOfficeHoursApi = (): OfficeHoursApi => ({
  list: async () => [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }],
});
