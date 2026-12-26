/**
 * Leads through the staff panel's own endpoints:
 *   /staff/leads        website leads (GTM: everyone sees, head + leads follow up)
 *   /staff/meta-leads   Facebook/Meta leads, with a "next follow-up by" deadline
 * Who may do what lives in the backend (teamLeadService / metaLeadService). A
 * 409 carries the lead as it is now (someone else took it, it closed, it
 * changed); the screen shows that instead of guessing.
 */
import type { Http } from './http';
import type {
  FollowUpStatus, LeadContact, LeadPerson, LeadWrite, MetaLead, MetaLeadDetail, MetaLeadPage, MetaLeadYou,
  WebsiteLead, WebsiteLeadDetail, WebsiteLeadPage,
} from './types';

export type LeadView = 'all' | 'free' | 'mine' | 'resolved';
/** Website leads: the server sorts by its priority score unless told otherwise. */
export type LeadSort = 'newest' | 'score';
export type FollowUpInput = { status: FollowUpStatus; note: string; nextAt?: string; lateReason?: string };

export interface LeadsApi {
  /** Who a lead can be moved to. Empty unless the server lets this person move leads (GTM head, admin). */
  websitePeople(): Promise<LeadPerson[]>;
  websiteMove(id: string, userId: string): Promise<LeadWrite<WebsiteLead>>;
  /** `seen`: what the form opened with; the server refuses if someone saved in between. */
  websiteEdit(id: string, next: LeadContact, seen: LeadContact): Promise<LeadWrite<WebsiteLead>>;
  metaPeople(): Promise<LeadPerson[]>;
  metaMove(id: string, userId: string): Promise<LeadWrite<MetaLead>>;
  metaEdit(id: string, edit: { revision: number; changes: Record<string, string>; extras: Record<string, string> }): Promise<LeadWrite<MetaLead>>;

  websiteList(opts: { view: LeadView; status?: 'open' | 'all'; cursor?: string | null; q?: string; source?: string; sort?: LeadSort }): Promise<WebsiteLeadPage>;
  website(id: string): Promise<WebsiteLeadDetail>;
  websiteTake(id: string): Promise<LeadWrite<WebsiteLead>>;
  websiteRelease(id: string): Promise<LeadWrite<WebsiteLead>>;
  websiteFollowUp(id: string, input: FollowUpInput): Promise<LeadWrite<WebsiteLead>>;
  websiteReschedule(id: string, input: { nextAt: string; reason?: string }): Promise<LeadWrite<WebsiteLead>>;

  metaList(opts: { view: LeadView; due?: 'overdue' | 'today'; cursor?: string | null; q?: string; tab?: string }): Promise<MetaLeadPage>;
  meta(id: string): Promise<{ lead: MetaLeadDetail; you: MetaLeadYou }>;
  metaTake(id: string): Promise<LeadWrite<MetaLead>>;
  metaRelease(id: string): Promise<LeadWrite<MetaLead>>;
  metaFollowUp(id: string, input: FollowUpInput): Promise<LeadWrite<MetaLead>>;
  metaReschedule(id: string, input: { nextAt: string; reason?: string }): Promise<LeadWrite<MetaLead>>;
}

const enc = encodeURIComponent;

export function leadListPath(
  kind: 'website' | 'meta',
  { view, status = 'open', due, cursor, q, source, tab, sort }: { view: LeadView; status?: 'open' | 'all'; due?: 'overdue' | 'today'; cursor?: string | null; q?: string; source?: string; tab?: string; sort?: LeadSort },
): string {
  const qs = new URLSearchParams({ view });
  // Website leads: open ones (new / contacted / qualified), like the panel's default; the app-wide search asks for all.
  // Resolved is its own list, last closed first: no status or sort.
  if (kind === 'website' && view !== 'resolved') qs.set('status', status);
  // One lead signal (Rexa, project enquiries, failed checkout…); the server checks it.
  if (kind === 'website' && source) qs.set('source', source);
  if (kind === 'website' && sort && view !== 'resolved') qs.set('sort', sort);
  if (kind === 'meta' && due) qs.set('due', due);
  // One Meta sheet tab (Follow-ups → Project enquiries → From Meta ads).
  if (kind === 'meta' && tab) qs.set('tab', tab.slice(0, 120));
  const word = q?.trim();
  if (word) qs.set('q', word.slice(0, 60));
  if (cursor) qs.set('cursor', cursor);
  return `/staff/${kind === 'website' ? 'leads' : 'meta-leads'}?${qs}`;
}

/** Only the fields the server reads; empty optional ones are left out. */
export function followUpBody(input: FollowUpInput): Record<string, string> {
  const body: Record<string, string> = { status: input.status, note: input.note.trim() };
  if (input.nextAt) body.nextAt = input.nextAt;
  if (input.lateReason?.trim()) body.lateReason = input.lateReason.trim();
  return body;
}

export function createLeadsApi(http: Http): LeadsApi {
  const W = '/staff/leads';
  const M = '/staff/meta-leads';
  return {
    websitePeople: async () => (await http.get<{ sellers?: LeadPerson[] }>(`${W}/people`)).sellers ?? [],
    websiteMove: (id, userId) => http.post(`${W}/${enc(id)}/reassign`, { userId }),
    websiteEdit: (id, next, seen) => http.patch(`${W}/${enc(id)}`, { ...next, seen }),
    metaPeople: async () => (await http.get<{ members?: LeadPerson[] }>(`${M}/people`)).members ?? [],
    metaMove: (id, userId) => http.post(`${M}/${enc(id)}/reassign`, { userId }),
    metaEdit: (id, edit) => http.patch(`${M}/${enc(id)}`, edit),

    websiteList: (o) => http.get<WebsiteLeadPage>(leadListPath('website', o)),
    website: async (id) => (await http.get<{ lead: WebsiteLeadDetail }>(`${W}/${enc(id)}`)).lead,
    websiteTake: (id) => http.post(`${W}/${enc(id)}/follow-up`, {}),
    websiteRelease: (id) => http.post(`${W}/${enc(id)}/release`, {}),
    websiteFollowUp: (id, input) => http.post(`${W}/${enc(id)}/follow-ups`, followUpBody(input)),
    websiteReschedule: (id, { nextAt, reason }) =>
      http.post(`${W}/${enc(id)}/next-follow-up`, { nextAt, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),

    metaList: (o) => http.get<MetaLeadPage>(leadListPath('meta', o)),
    meta: (id) => http.get<{ lead: MetaLeadDetail; you: MetaLeadYou }>(`${M}/${enc(id)}`),
    metaTake: (id) => http.post(`${M}/${enc(id)}/follow-up`, {}),
    metaRelease: (id) => http.post(`${M}/${enc(id)}/release`, {}),
    metaFollowUp: (id, input) => http.post(`${M}/${enc(id)}/follow-ups`, followUpBody(input)),
    metaReschedule: (id, { nextAt, reason }) =>
      http.post(`${M}/${enc(id)}/next-follow-up`, { nextAt, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),
  };
}
