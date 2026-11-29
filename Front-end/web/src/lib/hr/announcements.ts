/**
 * HR notices (/api/v1/hr/announcements). Kept beside lib/hr/api.ts rather than
 * inside it so this feature's client is one file. Writes never auto-retry:
 * create is idempotent on `clientRequestId` anyway, and a person should see a
 * failure and choose to try again (the SAME id is reused on that retry).
 */
import apiClient from '@/lib/api-client';
import { ApiError } from '@/lib/api-types';
import { postForm } from '@/lib/postForm';
import type { StaffTeam } from '@/lib/staffTeams';

export type Announcement = {
  id: string;
  title: string;
  body: string;
  attachment: { kind: 'image' | 'pdf'; fileName: string; mimeType: string; sizeBytes: number } | null;
  audience: { all: boolean; teams: StaffTeam[]; label: string };
  pinned: boolean;
  publishedAt: string;
  createdByName: string;
  readCount?: number;
  audienceCount?: number;
};

export type AnnouncementPerson = { id: string; name: string; team: string; teamLabel: string; designation: string };
export type AnnouncementReads = {
  announcement: Announcement;
  audienceCount: number;
  readCount: number;
  read: (AnnouncementPerson & { readAt: string })[];
  notRead: AnnouncementPerson[];
};

export type AnnouncementInput = {
  clientRequestId: string;
  title: string;
  body: string;
  audience: 'all' | 'teams';
  teams: StaffTeam[];
  pinned: boolean;
  file?: File | null;
};

const WRITE = { retries: 0 } as const;
const seg = encodeURIComponent;

/** Build the multipart body (pure — tested). */
export function announcementForm(input: AnnouncementInput): FormData {
  const form = new FormData();
  form.set('clientRequestId', input.clientRequestId);
  form.set('title', input.title.trim());
  form.set('body', input.body.trim());
  form.set('audience', input.audience);
  if (input.audience === 'teams') form.set('teams', input.teams.join(','));
  form.set('pinned', input.pinned ? 'true' : 'false');
  if (input.file) form.set('file', input.file);
  return form;
}

/** "Read by 18 / 20" (pure). */
export const readLabel = (a: Pick<Announcement, 'readCount' | 'audienceCount'>) =>
  `Read by ${a.readCount ?? 0} / ${a.audienceCount ?? 0}`;

export const newClientRequestId = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

export const announcementApi = {
  list: (cursor?: string | null) =>
    apiClient.get<{ items: Announcement[]; nextCursor: string | null }>(`/hr/announcements${cursor ? `?cursor=${seg(cursor)}` : ''}`),
  create: async (input: AnnouncementInput) => {
    if (!input.file) {
      const { file: _f, ...json } = input;
      return apiClient.post<{ announcement: Announcement; replay: boolean }>('/hr/announcements', json, WRITE);
    }
    try {
      return await postForm<{ announcement: Announcement; replay: boolean }>('/hr/announcements', announcementForm(input));
    } catch (err) {
      const e = err as Error & { status?: number };
      throw new ApiError(e.status ?? 0, e.message, '/hr/announcements');
    }
  },
  setPinned: (id: string, pinned: boolean) =>
    apiClient.patch<{ announcement: Announcement }>(`/hr/announcements/${seg(id)}`, { pinned }, WRITE),
  remove: (id: string) => apiClient.delete<{ id: string }>(`/hr/announcements/${seg(id)}`, WRITE),
  reads: (id: string) => apiClient.get<AnnouncementReads>(`/hr/announcements/${seg(id)}/reads`),
  attachment: (id: string) => apiClient.get<{ url: string; fileName: string }>(`/hr/announcements/${seg(id)}/attachment`),
};
