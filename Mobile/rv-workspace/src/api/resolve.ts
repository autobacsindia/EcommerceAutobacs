/**
 * Resolve: the team is done with a lead or chat. It moves to Resolved, nothing is
 * deleted, and it can be opened again. The same three endpoints on all four records:
 *   GET  …/:id/resolve   the reasons to pick, and what stays open
 *   POST …/:id/resolve   { reason, note, lastInboundAt? }
 *   POST …/:id/reopen
 * A 409 means it changed meanwhile (sold, someone else has it, the customer just
 * wrote): show the message and read the record again.
 */
import type { Http } from './http';

export type ResolveKind = 'website' | 'meta' | 'whatsapp' | 'instagram';
/** Who closed it, when and why, as the server sends it. */
export type Resolved = { at: string | null; by: string | null; reason: string | null; label: string; note: string };
/** One line of a chat's own resolve history. */
export type ResolutionEntry = { type: 'resolve' | 'reopen'; at: string; by: string | null; label: string | null; note: string };
export type ResolveInfo = {
  reasons: { key: string; label: string; needsNote: boolean }[];
  noteMax: number;
  otherOpenLeads: number;
  openQuotations: string[];
};
export type ResolveInput = {
  reason: string;
  note: string;
  /** Chats: the newest customer message on screen, so an unseen one is never closed. */
  lastInboundAt?: string | null;
};
export interface ResolveApi {
  info(kind: ResolveKind, id: string): Promise<ResolveInfo>;
  resolve(kind: ResolveKind, id: string, input: ResolveInput): Promise<{ outcome: string }>;
  reopen(kind: ResolveKind, id: string): Promise<{ outcome: string }>;
}

const BASE: Record<ResolveKind, string> = {
  website: '/staff/leads', meta: '/staff/meta-leads', whatsapp: '/staff/whatsapp-chats', instagram: '/staff/instagram-chats',
};
export const isChat = (kind: ResolveKind) => kind === 'whatsapp' || kind === 'instagram';
export const resolvePath = (kind: ResolveKind, id: string, action: 'resolve' | 'reopen') => `${BASE[kind]}/${encodeURIComponent(id)}/${action}`;

export function resolveBody(kind: ResolveKind, input: ResolveInput): Record<string, unknown> {
  return { reason: input.reason, note: input.note.trim(), ...(isChat(kind) && { lastInboundAt: input.lastInboundAt ?? null }) };
}

export const createResolveApi = (http: Http): ResolveApi => ({
  info: (kind, id) => http.get<ResolveInfo>(resolvePath(kind, id, 'resolve')),
  resolve: (kind, id, input) => http.post<{ outcome: string }>(resolvePath(kind, id, 'resolve'), resolveBody(kind, input)),
  reopen: (kind, id) => http.post<{ outcome: string }>(resolvePath(kind, id, 'reopen'), {}),
});
