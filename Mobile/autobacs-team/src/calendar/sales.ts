/** Sales calendar events (/staff/calendar): the shape and the "How did it go?" answers, the same keys as the server's. */
export type FollowUp = 'responded' | 'whatsapp' | 'converted' | 'no_response' | 'not_interested' | 'other';
export const FOLLOW_UPS: { value: FollowUp; label: string }[] = [
  { value: 'responded', label: 'Responded' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'converted', label: 'Converted' },
  { value: 'no_response', label: 'No response' },
  { value: 'not_interested', label: 'Not interested' },
  { value: 'other', label: 'Others' },
];
export const NOTE_MAX = 500;

export type SalesEventDetail = {
  id: string; category: string; rev: number; done?: boolean; can: { edit: boolean; work: boolean };
  description: string; detailsHidden: boolean; customer: { name: string; phone: string } | null;
  outcome: { status: FollowUp; label: string; note: string } | null; doneAt: string | null; doneByName: string;
};
export type DoneBody = { rev: number; done: boolean; outcome?: FollowUp; note?: string };

/** A follow-up or a lead call is done only with what came of it. */
export const asksOutcome = (category: string) => category === 'follow_up' || category === 'lead';
export function outcomeProblem(outcome: FollowUp | '', note: string): string {
  if (!outcome) return 'Choose how it went.';
  return outcome === 'other' && !note.trim() ? 'Write what happened.' : '';
}
