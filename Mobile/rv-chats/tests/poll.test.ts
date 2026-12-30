import { applyToThread, applyToTimeline } from '../src/lib/timeline';
import { barShare, addOption, checkPollDraft, editOption, removeOption, typeOption, myVotes, nextVotes, withVote, POLL_MAX_OPTIONS, pollCardWidth } from '../src/lib/poll';
import type { Poll } from '../src/api/types';
import { msg } from './fixtures';

const poll = (over: Partial<Poll> = {}): Poll => ({
  question: 'Which seat cover?',
  multiple: false,
  voterCount: 2,
  options: [
    { id: 'o1', text: 'A', count: 1, userIds: ['anu'] },
    { id: 'o2', text: 'B', count: 1, userIds: ['me'] },
    { id: 'o3', text: 'C', count: 0, userIds: [] },
  ],
  ...over,
});

describe('poll votes (same rule as the server)', () => {
  test('single answer: a tap moves my vote; tapping my answer takes it back', () => {
    expect(nextVotes(poll(), 'me', 'o3')).toEqual(['o3']);
    expect(nextVotes(poll(), 'me', 'o2')).toEqual([]);
  });

  test('multiple answers: a tap toggles one answer', () => {
    expect(nextVotes(poll({ multiple: true }), 'me', 'o1')).toEqual(['o2', 'o1']);
    expect(nextVotes(poll({ multiple: true }), 'anu', 'o1')).toEqual([]);
  });

  test('withVote replaces my whole choice, recounts, and is the same state when repeated', () => {
    const p = withVote(poll(), 'me', ['o1']);
    expect(p.options.map((o) => o.count)).toEqual([2, 0, 0]);
    expect(myVotes(p, 'me')).toEqual(['o1']);
    expect(p.voterCount).toBe(2);
    expect(withVote(p, 'me', ['o1'])).toEqual(p);
    expect(withVote(p, 'me', []).voterCount).toBe(1);
  });

  test('bars are measured against the most-voted answer', () => {
    const p = withVote(poll(), 'me', ['o1']);
    expect(barShare(p, 'o1')).toBe(1);
    expect(barShare(p, 'o3')).toBe(0);
    expect(barShare(poll({ options: [{ id: 'o1', text: 'a', count: 0, userIds: [] }] }), 'o1')).toBe(0);
  });
});

describe('create poll form', () => {
  test('needs a question and two different answers', () => {
    expect(checkPollDraft('', ['a', 'b']).error).toBeTruthy();
    expect(checkPollDraft('Q', ['a', '  ']).error).toBeTruthy();
    expect(checkPollDraft('Q', ['Red', 'red']).error).toBe('Each option must be different');
    expect(checkPollDraft('  Which   one? ', [' A ', '', 'B'])).toEqual({ question: 'Which one?', options: ['A', 'B'], error: null });
  });

  test('typing in the last box opens another, up to the limit', () => {
    expect(editOption(['', ''], 1, 'B')).toEqual(['', 'B', '']);
    expect(editOption(['A', '', ''], 0, 'AA')).toEqual(['AA', '', '']);
    const full = Array.from({ length: POLL_MAX_OPTIONS }, (_, i) => (i < POLL_MAX_OPTIONS - 1 ? `o${i}` : ''));
    expect(editOption(full, POLL_MAX_OPTIONS - 1, 'last')).toHaveLength(POLL_MAX_OPTIONS);
  });
});

describe('where the cursor goes in "Create poll"', () => {
  test('typing opens the next box but keeps the cursor, so a word is not split over boxes', () => {
    expect(typeOption({ options: ['Canteen', ''], focusAt: -1 }, 1, 'O')).toEqual({ options: ['Canteen', 'O', ''], focusAt: -1 });
  });
  test('"Add option" moves the cursor to its new box, once', () => {
    const added = addOption({ options: ['A', 'B'], focusAt: -1 });
    expect(added).toEqual({ options: ['A', 'B', ''], focusAt: 2 });
    expect(typeOption(added, 0, 'AA').focusAt).toBe(-1);
    expect(removeOption(added, 2)).toEqual({ options: ['A', 'B'], focusAt: -1 });
  });
});

describe('live poll updates', () => {
  test('a message_poll event updates the poll in the timeline; the same event twice changes nothing more', () => {
    const m = msg({ seq: 1, poll: poll() });
    const next = withVote(poll(), 'ravi', ['o3']);
    const ev = { type: 'message_poll' as const, channelId: 'c1', messageId: m.id, threadRoot: null, poll: next };
    const once = applyToTimeline([m], ev);
    expect(once[0].poll).toEqual(next);
    expect(applyToTimeline(once, ev)[0].poll).toEqual(next);
  });

  test('a vote on a thread reply goes to that thread, not the timeline', () => {
    const reply = msg({ seq: 2, threadRoot: 'root1', poll: poll() });
    const ev = { type: 'message_poll' as const, channelId: 'c1', messageId: reply.id, threadRoot: 'root1', poll: withVote(poll(), 'ravi', ['o1']) };
    const list = [reply];
    expect(applyToTimeline(list, ev)).toBe(list);
    expect(applyToThread('root1', list, ev)[0].poll?.options[0].count).toBe(2);
  });

  test('a deleted poll shows no answers', () => {
    const m = msg({ seq: 1, poll: poll() });
    expect(applyToTimeline([m], { type: 'message_deleted', channelId: 'c1', messageId: m.id })[0].poll).toBeNull();
  });
});

describe('pollCardWidth', () => {
  it('fits inside the bubble on a normal phone', () => {
    // 412-wide phone: bubble inner room = (412-20)*0.82-20 = 301 → capped at 300
    expect(pollCardWidth(412)).toBe(300);
    // 360-wide phone: (360-20)*0.82-20 = 258
    expect(pollCardWidth(360)).toBe(258);
  });
  it('stays inside the narrower bubble of someone else in a group', () => {
    // MessageList gives that bubble 82% of the screen minus the 34 for the sender's face.
    for (const screen of [320, 360, 412]) {
      const bubble = Math.round(screen * 0.82) - 34;
      expect(pollCardWidth(screen, bubble)).toBeLessThanOrEqual(bubble - 20);
    }
    expect(pollCardWidth(412, 304)).toBe(284);
  });
  it('never exceeds the cap on tablets or drops below a usable width', () => {
    expect(pollCardWidth(1200)).toBe(300);
    expect(pollCardWidth(200)).toBe(180);
  });
});
