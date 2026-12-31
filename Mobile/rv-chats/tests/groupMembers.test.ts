import { chatLook } from '../src/lib/chatLook';
import { personActions } from '../src/lib/groupMembers';
import { chan } from './fixtures';

const o = { meId: 'me', run: false, manage: false, iRunIt: false, automatic: false };
const who = (id: string, x = {}) => ({ id, ...x });

describe('what I may do to someone in a group', () => {
  test('an ordinary member: nothing', () => expect(personActions(who('a'), o)).toEqual([]));
  test('a moderator takes out ordinary members only', () => {
    const m = { ...o, manage: true };
    expect(personActions(who('a'), m)).toEqual(['remove']);
    expect(personActions(who('a', { groupAdmin: true }), m)).toEqual([]);
    expect(personActions(who('a', { moderator: true }), m)).toEqual([]);
    expect(personActions(who('me'), m)).toEqual([]);
  });
  test('a group admin appoints, hands over and removes; another admin is stepped down first', () => {
    const a = { ...o, manage: true, run: true, iRunIt: true };
    expect(personActions(who('a'), a)).toEqual(['admin-on', 'mod-on', 'handover', 'remove']);
    expect(personActions(who('a', { moderator: true }), a)).toEqual(['admin-on', 'mod-off', 'handover', 'remove']);
    expect(personActions(who('a', { groupAdmin: true }), a)).toEqual(['admin-off', 'handover']);
  });
  test('a built-in chat has no moderators and is never handed over', () =>
    expect(personActions(who('a'), { ...o, manage: true, run: true, iRunIt: true, automatic: true })).toEqual(['admin-on', 'remove']));
});

test('a padlock only while the group is private', () => {
  const icon = (whoJoins?: 'invite' | 'ask' | 'open') => chatLook(chan({ kind: 'space', audience: 'members', name: 'Leaders', whoJoins }))?.icon;
  expect([icon(), icon('invite'), icon('ask'), icon('open')]).toEqual(['lock-closed', 'lock-closed', 'people', 'people']);
});
