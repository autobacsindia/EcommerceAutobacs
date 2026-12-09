/**
 * Demo data for My profile, Change password, My team and Past members
 * (EXPO_PUBLIC_WS_MOCK=1): made up, in memory, nothing sent anywhere.
 */
import { ApiError } from './http';
import type { Invite, Member, MyProfile, PastMemberNote, PastMemberProfile, PeopleApi } from './people';
import { mockMe } from './mock';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

export function createMockPeopleApi(): PeopleApi {
  const me = mockMe();
  let profile: MyProfile = {
    name: me.name, email: me.email, phone: '9800000010', role: 'staff', teamLabel: me.staff?.teamLabel ?? null, avatar: { url: '' },
    profile: { jobTitle: 'Sales Executive', dateOfBirth: '1996-04-12', emergencyContact: { name: 'Ravi (brother)', phone: '9840012345' }, bio: 'Chennai sales leads.' },
  };
  let members: Member[] = [
    { id: 'u-me', name: me.name, email: me.email, phone: '9800000010', isHead: !!me.staff?.isHead, addedAt: ago(24 * 300), roleLabel: me.staff?.roleLabel ?? (me.staff?.isHead ? 'Head' : 'Member') },
    { id: 'u2', name: 'Asha Pillai', email: '', phone: '9800000011', isHead: false, addedAt: ago(24 * 90), username: 'asha.gtm', companyAccount: true, roleLabel: 'Member', canViewPassword: true },
    { id: 'u3', name: 'Imran Sheikh', email: 'imran@example.test', phone: '9800000012', isHead: false, addedAt: ago(24 * 20), roleLabel: 'Member' },
  ];
  let invites: Invite[] = [{ id: 'i1', name: 'Neha Rao', email: 'neha@example.test', phone: '9800000013', isHead: false, expiresAt: ago(-30), expired: false }];
  const past: PastMemberProfile = {
    id: 'p1', name: 'Kiran Das', team: me.staff?.team ?? 'sales', teamLabel: me.staff?.teamLabel ?? 'GTM', roleLabel: 'Member',
    joinedOn: day(-420), lastDay: day(-12), daysOnTeam: 408, takenOverBy: 'Asha Pillai',
    sales: { orders: { paid: 42, paidValue: 618400, notPaid: 3, returned: 1, cancelled: 2 }, quotations: { sent: 61, accepted: 40 }, leads: { total: 120, won: 44, lost: 51 } },
    tasksDone: 96,
    training: [{ id: 'tr1', title: 'GTM basics', status: 'signed_off', signedOffAt: ago(24 * 380), signedOffByName: 'Demo Head' }],
    lessons: [{ id: 'l2', title: 'How to quote a seat cover set', audience: 'sales', createdAt: ago(24 * 200) }],
    handover: {
      note: 'Open quotations are with Asha. Mr. Shah (Om Auto) prefers calls after 4 pm.', noteByName: 'Kiran Das', noteAt: ago(24 * 13), takenOverBy: 'Asha Pillai',
      moved: [{ kind: 'task', label: 'T-221 Follow up Speedline flares', toName: 'Asha Pillai', at: ago(24 * 12) }],
    },
  };
  let notes: PastMemberNote[] = [
    { id: 'n1', body: 'His Thar customers still ask for him: pass them to Asha.', authorName: 'Demo Head', createdAt: ago(24 * 10), editedAt: null, rev: 1, can: { edit: false, delete: false } },
  ];
  const head = !!me.staff?.isHead;

  return {
    async profile() { await wait(); return profile; },
    async saveProfile(body) {
      await wait();
      if (body.name.trim().length < 2) throw new ApiError('Name must be between 2 and 80 characters', 400);
      profile = { ...profile, name: body.name, phone: body.phone, profile: { ...body.profile, emergencyContact: body.profile.emergencyContact ?? { name: '', phone: '' } } };
      return profile;
    },
    async setPhoto(photo) { await wait(); profile = { ...profile, avatar: { url: photo.uri } }; return photo.uri; },
    async removePhoto() { await wait(); profile = { ...profile, avatar: { url: '' } }; },
    async changePassword(current, next) {
      await wait();
      if (current.length < 4) throw new ApiError('Your current password is not correct.', 400);
      if (current === next) throw new ApiError('Choose a password different from the current one.', 400);
    },

    async team() {
      await wait();
      return { team: me.staff?.team ?? 'sales', teamLabel: me.staff?.teamLabel ?? 'GTM', canManage: head, members, invites };
    },
    async invite(body) {
      await wait();
      if (!head) throw new ApiError('Only the team head can add members.', 403);
      invites = [...invites, { id: `i${Date.now()}`, ...body, isHead: false, expiresAt: ago(-48), expired: false }];
      return { emailSent: true, existingAccount: false };
    },
    async withdrawInvite(id) { await wait(); invites = invites.filter((i) => i.id !== id); },
    async createAccount(body) {
      await wait();
      if (members.some((m) => m.username === body.username)) throw new ApiError('That username is already taken.', 409);
      members = [...members, { id: `u${Date.now()}`, name: body.name, email: '', phone: body.phone, isHead: false, addedAt: ago(0), username: body.username, companyAccount: true, roleLabel: 'Member', subRole: body.subRole ?? null }];
    },
    async resetPassword(memberId) {
      await wait();
      if (!members.find((m) => m.id === memberId)?.companyAccount) throw new ApiError('Only a company account’s password can be changed here.', 400);
    },
    async removeMember(memberId) { await wait(); members = members.filter((m) => m.id !== memberId); },

    async pastMembers() { await wait(); return { members: [past], nextCursor: null }; },
    async pastMember(id) {
      await wait();
      if (id !== past.id) throw new ApiError('Not found.', 404);
      return past;
    },
    async pastNotes() { await wait(); return { notes, canWrite: true, nextCursor: null }; },
    async addPastNote(_id, body) {
      await wait();
      notes = [{ id: `n${Date.now()}`, body, authorName: me.name, createdAt: ago(0), editedAt: null, rev: 1, can: { edit: true, delete: true } }, ...notes];
    },
    async editPastNote(_id, noteId, body, rev) {
      await wait();
      const n = notes.find((x) => x.id === noteId);
      if (!n) throw new ApiError('Note not found.', 404);
      if (n.rev !== rev) throw new ApiError('This note was changed meanwhile. It has been reloaded.', 409);
      notes = notes.map((x) => (x.id === noteId ? { ...x, body, rev: rev + 1, editedAt: ago(0) } : x));
    },
    async deletePastNote(_id, noteId) { await wait(); notes = notes.filter((x) => x.id !== noteId); },
    async pastTasks() {
      await wait();
      return { tasks: [{ id: 't9', number: 198, title: 'Call back Fortuner enquiry', completedAt: ago(24 * 20) }], nextCursor: null };
    },
    async pastOrders() {
      await wait();
      return { orders: [{ id: 'o7', number: 'AB-23980', createdAt: ago(24 * 40), totalAmount: 18400, status: 'delivered', paymentStatus: 'paid' }], nextCursor: null };
    },
  };
}
