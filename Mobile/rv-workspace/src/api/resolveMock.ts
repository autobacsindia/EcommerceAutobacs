/** Resolve in the demo build: changes the demo leads and chats in place. */
import { mockSetChatResolved } from './gtmMock';
import { ApiError } from './http';
import { mockSetLeadResolved } from './mock';
import { isChat, type ResolveApi, type Resolved, type ResolveInfo, type ResolveKind } from './resolve';

const REASONS: ResolveInfo['reasons'] = [
  { key: 'not_interested', label: 'Not interested', needsNote: false },
  { key: 'wrong_number', label: 'Wrong number', needsNote: false },
  { key: 'bought_elsewhere', label: 'Bought elsewhere', needsNote: false },
  { key: 'already_bought', label: 'Already bought from us', needsNote: false },
  { key: 'duplicate', label: 'Duplicate', needsNote: false },
  { key: 'other', label: 'Other', needsNote: true },
];
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const set = (kind: ResolveKind, id: string, resolved: Resolved | null) => {
  if (kind === 'website' || kind === 'meta') mockSetLeadResolved(kind, id, resolved);
  else mockSetChatResolved(kind, id, resolved);
};

export const createMockResolveApi = (): ResolveApi => ({
  async info(kind) {
    await wait();
    return { reasons: REASONS, noteMax: 500, otherOpenLeads: isChat(kind) ? 1 : 0, openQuotations: kind === 'website' ? ['RV-Q-0042'] : [] };
  },
  async resolve(kind, id, { reason, note }) {
    await wait();
    const r = REASONS.find((x) => x.key === reason);
    if (!r || (r.needsNote && !note.trim())) throw new ApiError('Pick a reason.', 400);
    set(kind, id, { at: new Date().toISOString(), by: 'Demo Staff', reason, label: r.label, note: note.trim() });
    return { outcome: 'resolved' };
  },
  async reopen(kind, id) {
    await wait();
    set(kind, id, null);
    return { outcome: 'reopened' };
  },
});
