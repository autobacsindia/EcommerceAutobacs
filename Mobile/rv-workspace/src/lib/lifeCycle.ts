/**
 * The order life cycle on the phone: what is still missing before a form is sent. Pure,
 * tested in tests/lifeCycle.test.ts. The server checks all of it again.
 */
export type CallDraft = { needs: string; fitting: boolean | null; handoverDate: string };
export function callMissing(d: CallDraft): string {
  if (!d.needs.trim()) return 'Write what the customer needs.';
  if (d.fitting === null) return 'Choose whether the customer wants us to arrange fitting.';
  return d.handoverDate ? '' : 'Choose the handover date agreed with the customer.';
}

export type FeedbackDraft = { result: 'good' | 'problem' | ''; note: string };
export function feedbackMissing(d: FeedbackDraft): string {
  if (!d.result) return 'Choose how it went.';
  return d.result === 'problem' && !d.note.trim() ? 'Write what the problem is, so Operations can sort it out.' : '';
}
