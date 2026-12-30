/** HR's notices: the form's checks and words, the same as the website's (pure — tests/staffNotices.test.ts). */
import { ApiError } from '../api/http';
import type { AnnouncementInput, AudienceInput } from '../api/staffAdmin';
import type { AudiencePerson, HrAnnouncement } from '../api/types';
import type { PickedFile } from '../lib/certificate';
import { teamLabel } from '../lib/staff';

export const TITLE_MAX = 120;
export const BODY_MAX = 5000;

export type NoticeForm = { title: string; body: string; pinned: boolean; mode: AudienceInput['mode']; teams: string[]; people: AudiencePerson[] };
export const noticeForm = (a?: HrAnnouncement | null): NoticeForm =>
  a ? { title: a.title, body: a.body, pinned: a.pinned, mode: a.audience.mode, teams: a.audience.teams, people: a.audience.people }
    : { title: '', body: '', pinned: false, mode: 'all', teams: [], people: [] };

export function noticeProblem(f: NoticeForm): string {
  if (!f.title.trim()) return 'Add a title.';
  if (f.title.trim().length > TITLE_MAX) return `The title can be up to ${TITLE_MAX} characters.`;
  if (!f.body.trim()) return 'Write the announcement text.';
  if (f.mode === 'teams' && !f.teams.length) return 'Pick at least one team.';
  if (f.mode === 'people' && !f.people.length) return 'Pick at least one person.';
  return '';
}
export const noticeInput = (f: NoticeForm, file: PickedFile | null, removeAttachment: boolean): AnnouncementInput => ({
  title: f.title.trim(), body: f.body.trim(), pinned: f.pinned,
  audience: f.mode === 'teams' ? { mode: 'teams', teams: f.teams } : f.mode === 'people' ? { mode: 'people', employees: f.people.map((p) => p.id) } : { mode: 'all' },
  file, removeAttachment: !file && removeAttachment,
});

/** "Everyone", "GTM, Accounts", "4 people: Asha, Bina, Chitra and more". */
export function audienceText(a: HrAnnouncement['audience']): string {
  if (a.mode === 'all') return 'Everyone';
  if (a.mode === 'teams') return a.teams.map(teamLabel).join(', ');
  const names = a.people.map((p) => p.name);
  return `${names.length} ${names.length === 1 ? 'person' : 'people'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' and more' : ''}`;
}

/**
 * Some saves have no repeat guard on the server (a new notice, a new person, a file). When
 * no answer came back it may still have been saved: say so, so nobody sends it twice.
 */
export const unsureText = (err: unknown, where: string): string | null =>
  err instanceof ApiError && err.status === 0 ? `We could not confirm whether this was saved. Check ${where} before you try again.` : null;
