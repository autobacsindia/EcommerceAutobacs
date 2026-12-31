/**
 * Team and people pages of the RV web staff panel, through its own endpoints
 * (nothing new on the server):
 *
 *   My profile       GET /profile, PUT /profile { name, phone, profile }, POST /profile/avatar (multipart `avatar`), DELETE /profile/avatar
 *   Change password  POST /staff/password { currentPassword, newPassword }   (email logins only; a company account is refused)
 *   My team          GET /staff/team (members + open invites + canManage)
 *                    POST /staff/invites { name, email, phone }, DELETE /staff/invites/:id
 *                    POST /staff/accounts { name, username, phone, password, subRole? }
 *                    POST /staff/members/:id/password { password }, POST /staff/members/:id/deactivate
 *   Past members     GET /staff/past-members?cursor, /:id, /:id/tasks, /:id/orders, /:id/notes
 *                    POST /:id/notes { body }, PATCH /:id/notes/:noteId { body, rev }, DELETE /:id/notes/:noteId
 *
 * The server checks every request and decides who may. None of these writes
 * carries an idempotency key on RV web (a team note carries `rev`); the screens
 * disable the button while a request is out and re-read afterwards.
 * Passwords pass straight through to the request: never logged, never stored.
 */
import type { Http } from './http';
import type { Frame, StaffTeam } from './types';
import { withPhoto } from './tasks';

const enc = encodeURIComponent;
const cursorQ = (cursor?: string | null) => (cursor ? `?cursor=${enc(cursor)}` : '');

// ── my profile ───────────────────────────────────────────────────────────────

/** GET /profile `me` (routes/profile.js ownProfileOf). */
export type MyProfile = {
  name: string;
  email: string;
  phone: string;
  role: string;
  teamLabel: string | null;
  avatar: { url: string };
  profile: { jobTitle: string; dateOfBirth: string; emergencyContact: { name: string; phone: string }; bio: string };
};

export type ProfileBody = {
  name: string;
  phone: string;
  profile: { jobTitle: string; dateOfBirth: string; emergencyContact: { name: string; phone: string } | null; bio: string };
};

// ── my team ──────────────────────────────────────────────────────────────────

export type Member = {
  id: string; name: string; email: string; phone: string; isHead: boolean; addedAt: string;
  username?: string | null; companyAccount?: boolean;
  /** GTM: 'lead' | 'executive' | 'support' (null for heads and other teams). */
  subRole?: string | null;
  roleLabel?: string | null;
  canViewPassword?: boolean;
  /** Their last day (YYYY-MM-DD) once it has passed and access is still on. */
  leftOn?: string | null;
};
export type Invite = { id: string; name: string; email: string; phone: string; isHead: boolean; expiresAt: string; expired: boolean };
export type TeamList = { team: StaffTeam; teamLabel: string; canManage: boolean; members: Member[]; invites: Invite[] };
export type InviteBody = { name: string; email: string; phone: string };
export type InviteResult = { emailSent: boolean; existingAccount: boolean };
export type AccountBody = { name: string; username: string; phone: string; password: string; subRole?: string };

// ── past members ─────────────────────────────────────────────────────────────

export type PastMember = {
  id: string; name: string; team: string; teamLabel: string; roleLabel: string;
  joinedOn: string | null; lastDay: string | null; daysOnTeam: number | null;
};
export type PastMemberSales = {
  orders: { paid: number; paidValue: number; notPaid: number; returned: number; cancelled: number };
  quotations: { sent: number; accepted: number };
  leads: { total: number; won: number; lost: number };
};
export type PastMemberProfile = PastMember & {
  takenOverBy: string;
  sales: PastMemberSales | null;
  tasksDone: number;
  training: { id: string; title: string; status: string; signedOffAt: string | null; signedOffByName: string }[];
  lessons: { id: string; title: string; audience: string; createdAt: string }[];
  handover: {
    note: string; noteByName: string; noteAt: string | null; takenOverBy: string;
    moved: { kind: 'task' | 'lead' | 'quotation' | 'lesson'; label: string; toName: string; at: string }[];
  } | null;
};
export type PastMemberNote = {
  id: string; body: string; authorName: string; createdAt: string; editedAt: string | null; rev: number;
  can: { edit: boolean; delete: boolean };
};
export type PastTask = { id: string; number: number; title: string; completedAt: string | null };
export type PastOrder = { id: string; number: string; createdAt: string; totalAmount: number; status: string; paymentStatus: string };
export type PastMemberPage = { members: PastMember[]; nextCursor: string | null };
export type PastNotePage = { notes: PastMemberNote[]; canWrite: boolean; nextCursor: string | null };
export type PastTaskPage = { tasks: PastTask[]; nextCursor: string | null };
export type PastOrderPage = { orders: PastOrder[]; nextCursor: string | null };

export interface PeopleApi {
  profile(): Promise<MyProfile>;
  saveProfile(body: ProfileBody): Promise<MyProfile>;
  /** Returns the new photo URL. */
  setPhoto(photo: Frame): Promise<string>;
  removePhoto(): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;

  team(): Promise<TeamList>;
  invite(body: InviteBody): Promise<InviteResult>;
  withdrawInvite(id: string): Promise<void>;
  createAccount(body: AccountBody): Promise<void>;
  resetPassword(memberId: string, password: string): Promise<void>;
  removeMember(memberId: string): Promise<void>;

  pastMembers(cursor?: string | null): Promise<PastMemberPage>;
  pastMember(id: string): Promise<PastMemberProfile>;
  pastNotes(id: string, cursor?: string | null): Promise<PastNotePage>;
  addPastNote(id: string, body: string): Promise<void>;
  editPastNote(id: string, noteId: string, body: string, rev: number): Promise<void>;
  deletePastNote(id: string, noteId: string): Promise<void>;
  pastTasks(id: string, cursor?: string | null): Promise<PastTaskPage>;
  pastOrders(id: string, cursor?: string | null): Promise<PastOrderPage>;
}

export function createPeopleApi({ http, isWeb }: { http: Http; isWeb: boolean }): PeopleApi {
  const PAST = '/staff/past-members';
  return {
    profile: async () => (await http.get<{ me: MyProfile }>('/profile')).me,
    saveProfile: async (body) => (await http.put<{ user: MyProfile }>('/profile', body)).user,
    async setPhoto(photo) {
      const form = new FormData();
      await withPhoto(form, photo, isWeb, 'avatar');
      return (await http.upload<{ avatar?: { url?: string } }>('/profile/avatar', form)).avatar?.url ?? '';
    },
    removePhoto: async () => { await http.del('/profile/avatar'); },
    changePassword: async (currentPassword, newPassword) => { await http.post('/staff/password', { currentPassword, newPassword }); },

    team: () => http.get<TeamList>('/staff/team'),
    invite: (body) => http.post<InviteResult>('/staff/invites', body),
    withdrawInvite: async (id) => { await http.del(`/staff/invites/${enc(id)}`); },
    createAccount: async (body) => { await http.post('/staff/accounts', body); },
    resetPassword: async (memberId, password) => { await http.post(`/staff/members/${enc(memberId)}/password`, { password }); },
    removeMember: async (memberId) => { await http.post(`/staff/members/${enc(memberId)}/deactivate`, {}); },

    pastMembers: (cursor) => http.get<PastMemberPage>(`${PAST}${cursorQ(cursor)}`),
    pastMember: async (id) => (await http.get<{ member: PastMemberProfile }>(`${PAST}/${enc(id)}`)).member,
    pastNotes: (id, cursor) => http.get<PastNotePage>(`${PAST}/${enc(id)}/notes${cursorQ(cursor)}`),
    addPastNote: async (id, body) => { await http.post(`${PAST}/${enc(id)}/notes`, { body }); },
    editPastNote: async (id, noteId, body, rev) => { await http.patch(`${PAST}/${enc(id)}/notes/${enc(noteId)}`, { body, rev }); },
    deletePastNote: async (id, noteId) => { await http.del(`${PAST}/${enc(id)}/notes/${enc(noteId)}`); },
    pastTasks: (id, cursor) => http.get<PastTaskPage>(`${PAST}/${enc(id)}/tasks${cursorQ(cursor)}`),
    pastOrders: (id, cursor) => http.get<PastOrderPage>(`${PAST}/${enc(id)}/orders${cursorQ(cursor)}`),
  };
}
