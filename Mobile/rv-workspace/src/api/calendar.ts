/** The sales calendar (/staff/calendar), the same one RV web shows. */
import type { CalendarMonth, EventDetail, EventWrite, LeadDetail, LeadKind, LeadPick } from '../lib/calendar';
import type { Http } from './http';

export interface CalendarApi {
  month(from: string, to: string): Promise<CalendarMonth>;
  event(id: string): Promise<EventDetail>;
  lead(kind: LeadKind, id: string): Promise<LeadDetail>;
  searchLeads(q: string): Promise<LeadPick[]>;
  /** `clientId`: one per form, so a double tap or a retry makes one event. */
  create(clientId: string, body: Record<string, unknown>): Promise<EventWrite>;
  update(id: string, rev: number, body: Record<string, unknown>): Promise<EventWrite>;
  setDone(id: string, body: { rev: number; done: boolean; outcome?: string; note?: string }): Promise<EventWrite>;
  remove(id: string, rev: number): Promise<EventWrite>;
}

const enc = encodeURIComponent;

export function createCalendarApi(http: Http): CalendarApi {
  const B = '/staff/calendar';
  return {
    month: (from, to) => http.get<CalendarMonth>(`${B}?from=${enc(from)}&to=${enc(to)}`),
    event: async (id) => (await http.get<{ event: EventDetail }>(`${B}/events/${enc(id)}`)).event,
    lead: async (kind, id) => (await http.get<{ event: LeadDetail }>(`${B}/leads/${enc(kind)}/${enc(id)}`)).event,
    searchLeads: async (q) => (await http.get<{ customers: LeadPick[] }>(`${B}/customers?q=${enc(q)}`)).customers,
    create: (clientId, body) => http.post(`${B}/events`, { clientId, ...body }),
    update: (id, rev, body) => http.patch(`${B}/events/${enc(id)}`, { rev, ...body }),
    setDone: (id, body) => http.post(`${B}/events/${enc(id)}/done`, body),
    remove: (id, rev) => http.del(`${B}/events/${enc(id)}?rev=${rev}`),
  };
}
