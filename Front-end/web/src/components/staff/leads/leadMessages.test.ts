/** Lead messages follow the server's outcome: what it did gets one, a lost race or a repeat gets none. */
import { leadEditedMessage, leadMessage } from './leadMessages';

const lead = { id: 'l1', name: 'Arun Das', followingUp: { name: 'Anjali' }, nextFollowUp: { at: '2026-12-31T05:30:00Z' }, followUpStatus: { status: 'responded' } };

it('says who has the lead and what is next', () => {
  expect(leadMessage({ success: true, outcome: 'reassigned', lead })).toMatchObject({ id: 'lead:l1', title: 'Arun Das moved to Anjali', next: expect.stringMatching(/^follow up by /) });
  expect(leadMessage({ outcome: 'claimed', lead })?.title).toBe('You are now following up Arun Das');
  expect(leadMessage({ outcome: 'released', lead: { id: 'l1', name: '' } })?.title).toBe('This lead is free again');
  expect(leadMessage({ outcome: 'saved', lead })?.detail).toMatch(/^Result: /);
});

it.each(['changed', 'taken', 'closed', 'already_yours', 'already_free', 'duplicate', 'unchanged', 'not_following', 'already_resolved', 'sold'])('%s says nothing', (outcome) => {
  expect(leadMessage({ success: true, outcome, lead })).toBeNull();
});

it('a refused save says nothing even when it carries the lead', () => {
  expect(leadMessage({ success: false, outcome: 'saved', lead })).toBeNull();
});

it('an edit names the fields, not their values', () => {
  expect(leadEditedMessage('l1', 'Arun Das', ['Phone', 'Status']).detail).toBe('Changed: Phone, Status.');
});
