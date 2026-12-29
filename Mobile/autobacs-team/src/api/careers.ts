/** Job applicants and roles: the website's Careers page (/careers/admin, HR and admin only on the server). */
import type { Http } from './http';
import type { Page } from './types';

export type ApplicantStatus = 'new' | 'reviewing' | 'shortlisted' | 'rejected' | 'hired';
export type ApplicantRow = { id: string; roleTitle: string; fullName: string; email: string; phone?: string; city?: string; status: ApplicantStatus; createdAt: string };
/** A private file behind a link that stops working after a short while. */
export type SignedFile = { url: string; bytes: number };
export type ApplicantReply = { key: string; subject: string; text: string; sentByName?: string; status: 'sending' | 'sent' | 'failed'; error?: string; createdAt: string; sentAt?: string | null };
export type Applicant = ApplicantRow & {
  whatYouBring: string; howFound?: string; adminNotes?: string; replies?: ApplicantReply[];
  files: Partial<Record<'resume' | 'support' | 'videoOne' | 'videoTwo', SignedFile>>;
};
export type ReplyInput = { key: string; subject: string; message: string };
export type ReplyResult = { outcome?: 'sent' | 'duplicate' | 'failed'; message?: string; reply?: ApplicantReply; replies?: ApplicantReply[] };
export type RoleStatus = 'draft' | 'open' | 'closed' | 'filled';
export type RoleRow = { id: string; title: string; department?: string; category?: string; status: RoleStatus };

export interface CareersApi {
  applicants(status: ApplicantStatus | '', cursor?: string | null): Promise<Page<ApplicantRow>>;
  applicant(id: string): Promise<Applicant>;
  /** Moving to "rejected" makes the server email the applicant, once. */
  setApplicantStatus(id: string, status: ApplicantStatus): Promise<void>;
  saveNotes(id: string, adminNotes: string): Promise<void>;
  /** `key` = this draft: the server sends one email per key, however often it is asked. */
  reply(id: string, input: ReplyInput): Promise<ReplyResult>;
  roles(status: RoleStatus | ''): Promise<RoleRow[]>;
  setRoleStatus(id: string, status: 'open' | 'closed'): Promise<void>;
}

type Raw<T> = Omit<T, 'id'> & { _id: string };
const withId = <T extends { id: string }>(r: Raw<T>): T => ({ ...r, id: r._id }) as unknown as T;

export function createCareersApi(http: Http): CareersApi {
  const enc = encodeURIComponent;
  const one = (id: string) => `/careers/admin/applications/${enc(id)}`;
  return {
    // This server list goes by page number; the page wanted is the "cursor".
    async applicants(status, cursor) {
      const page = Number(cursor) || 1;
      const r = await http.get<{ applications?: Raw<ApplicantRow>[]; pagination?: { pages: number } }>(`/careers/admin/applications?page=${page}&limit=25${status ? `&status=${status}` : ''}`);
      return { items: (r.applications ?? []).map((x) => withId<ApplicantRow>(x)), nextCursor: page < (r.pagination?.pages ?? 1) ? String(page + 1) : null };
    },
    applicant: async (id) => withId<Applicant>((await http.get<{ application: Raw<Applicant> }>(one(id))).application),
    setApplicantStatus: async (id, status) => { await http.patch(one(id), { status }); },
    saveNotes: async (id, adminNotes) => { await http.patch(one(id), { adminNotes }); },
    reply: (id, input) => http.post<ReplyResult>(`${one(id)}/reply`, input),
    roles: async (status) => ((await http.get<{ postings?: Raw<RoleRow>[] }>(`/careers/admin/postings${status ? `?status=${status}` : ''}`)).postings ?? []).map((x) => withId<RoleRow>(x)),
    setRoleStatus: async (id, status) => { await http.put(`/careers/admin/postings/${enc(id)}`, { status }); },
  };
}

/** Demo: one made-up applicant and two roles, kept in memory. */
export function createMockCareers(): CareersApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const person: Applicant = {
    id: 'ap1', roleTitle: 'Sales executive', fullName: 'Kiran Sample', email: 'kiran@demo.test', phone: '9000000000', city: 'Kochi', status: 'new',
    createdAt: new Date().toISOString(), whatYouBring: 'Three years in car accessories.', howFound: 'A friend', adminNotes: '', replies: [], files: {},
  };
  const roles: RoleRow[] = [{ id: 'r1', title: 'Sales executive', department: 'GTM', status: 'open' }, { id: 'r2', title: 'Fitter', department: 'Workshop', status: 'closed' }];
  return {
    async applicants(status) { await wait(); return { items: !status || person.status === status ? [{ ...person }] : [], nextCursor: null }; },
    async applicant() { await wait(); return { ...person }; },
    async setApplicantStatus(_id, status) { await wait(); person.status = status; },
    async saveNotes(_id, notes) { await wait(); person.adminNotes = notes; },
    async reply(_id, input) {
      await wait();
      const reply: ApplicantReply = { key: input.key, subject: input.subject, text: input.message, status: 'sent', createdAt: new Date().toISOString(), sentAt: new Date().toISOString() };
      person.replies = [...(person.replies ?? []), reply];
      return { outcome: 'sent', reply, replies: person.replies };
    },
    async roles(status) { await wait(); return roles.filter((r) => !status || r.status === status).map((r) => ({ ...r })); },
    async setRoleStatus(id, status) { await wait(); const r = roles.find((x) => x.id === id); if (r) r.status = status; },
  };
}
