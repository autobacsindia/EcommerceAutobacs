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
  FollowUpStatus, LeadContact, LeadPerson, LeadWrite, MetaLead, MetaLeadActivity, MetaLeadDetail, MetaLeadPage, MetaLeadYou,
  WebsiteLead, WebsiteLeadDetail, WebsiteLeadPage,
} from './types';

export type LeadView = 'all' | 'free' | 'mine' | 'resolved';
/** Website leads: the server sorts by its priority score unless told otherwise. */
export type LeadSort = 'newest' | 'score' | 'updated';
/** RV web's filters. The server checks every value. */
export type LeadListOpts = {
  view: LeadView; cursor?: string | null; q?: string;
  /** Whose leads: a sales rep id (website) or a user id (Meta). Wins over `view`, except on Resolved. */
  person?: string;
  followUp?: string;
  /** Website only. 'open' unless said otherwise. */
  status?: string; source?: string; sort?: LeadSort; from?: string; to?: string;
  /** Meta only. */
  due?: 'overdue' | 'today'; tab?: string;
};
export type FollowUpInput = { status: FollowUpStatus; note: string; nextAt?: string; lateReason?: string; noBuyReason?: string };

export interface LeadsApi {
  /** Who a lead can be moved to. Empty unless the server lets this person move leads (GTM head, admin). */
  websitePeople(): Promise<LeadPerson[]>;
  websiteMove(id: string, userId: string): Promise<LeadWrite<WebsiteLead>>;
  /** `seen`: what the form opened with; the server refuses if someone saved in between. */
  websiteEdit(id: string, next: LeadContact, seen: LeadContact): Promise<LeadWrite<WebsiteLead>>;
  metaPeople(): Promise<LeadPerson[]>;
  metaMove(id: string, userId: string): Promise<LeadWrite<MetaLead>>;
  metaEdit(id: string, edit: { revision: number; changes: Record<string, string | null>; extras: Record<string, string> }): Promise<LeadWrite<MetaLead>>;

  /** Everyone leads can be filtered by (value = what `person` takes). */
  websiteFilterPeople(): Promise<{ value: string; label: string }[]>;
  metaFilterPeople(): Promise<{ value: string; label: string }[]>;

  websiteList(opts: LeadListOpts): Promise<WebsiteLeadPage>;
  website(id: string): Promise<WebsiteLeadDetail>;
  websiteTake(id: string): Promise<LeadWrite<WebsiteLead>>;
  websiteRelease(id: string): Promise<LeadWrite<WebsiteLead>>;
  websiteFollowUp(id: string, input: FollowUpInput): Promise<LeadWrite<WebsiteLead>>;
  websiteReschedule(id: string, input: { nextAt: string; reason?: string }): Promise<LeadWrite<WebsiteLead>>;

  metaList(opts: LeadListOpts): Promise<MetaLeadPage>;
  meta(id: string): Promise<{ lead: MetaLeadDetail; you: MetaLeadYou }>;
  metaTake(id: string): Promise<LeadWrite<MetaLead>>;
  metaRelease(id: string): Promise<LeadWrite<MetaLead>>;
  metaFollowUp(id: string, input: FollowUpInput): Promise<LeadWrite<MetaLead>>;
  metaReschedule(id: string, input: { nextAt: string; reason?: string }): Promise<LeadWrite<MetaLead>>;
  /** Heads and the admin ask; only the person following up answers. */
  metaAsk(id: string, question: string): Promise<LeadWrite<MetaLead>>;
  metaAnswer(id: string, answer: string): Promise<LeadWrite<MetaLead>>;
  metaActivity(days: 1 | 7 | 30): Promise<MetaLeadActivity>;
}

const enc = encodeURIComponent;

export function leadListPath(
  kind: 'website' | 'meta',
  { view, status = 'open', due, cursor, q, source, tab, sort, person, followUp, from, to }: LeadListOpts,
): string {
  // One person's leads: website has its own view for it; Meta takes `owner` on All (as RV web sends them).
  const one = person && view !== 'resolved';
  const qs = new URLSearchParams({ view: one ? (kind === 'website' ? 'person' : 'all') : view });
  if (person) qs.set(kind === 'website' ? 'rep' : 'owner', person);
  if (followUp) qs.set('followUp', followUp);
  if (kind === 'website' && from) qs.set('from', from);
  if (kind === 'website' && to) qs.set('to', to);
  // Website leads: open ones (new / contacted / qualified), like the panel's default; the app-wide search asks for all.
  // Resolved is its own list, last closed first: no status or sort.
  if (kind === 'website' && view !== 'resolved') qs.set('status', status);
  // One lead signal (Rexa, project enquiries, failed checkout…); the server checks it.
  if (kind === 'website' && source) qs.set('source', source);
  if (kind === 'website' && sort && view !== 'resolved') qs.set('sort', sort);
  if (kind === 'meta' && due && view !== 'resolved') qs.set('due', due);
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
  if (input.noBuyReason) body.noBuyReason = input.noBuyReason;
  return body;
}

export function createLeadsApi(http: Http): LeadsApi {
  const W = '/staff/leads';
  const M = '/staff/meta-leads';
  return {
    websitePeople: async () => (await http.get<{ sellers?: LeadPerson[] }>(`${W}/people`)).sellers ?? [],
    websiteFilterPeople: async () => ((await http.get<{ people?: { repId: string; name: string }[] }>(`${W}/people`)).people ?? []).map((p) => ({ value: p.repId, label: p.name })),
    metaFilterPeople: async () => ((await http.get<{ people?: { userId: string; name: string }[] }>(`${M}/people`)).people ?? []).map((p) => ({ value: p.userId, label: p.name })),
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
    metaAsk: (id, question) => http.post(`${M}/${enc(id)}/explanation`, { question: question.trim() }),
    metaAnswer: (id, answer) => http.post(`${M}/${enc(id)}/explanation/answer`, { answer: answer.trim() }),
    metaActivity: (days) => http.get<MetaLeadActivity>(`${M}/activity?days=${days}`),
  };
}
