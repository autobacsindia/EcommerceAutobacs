/** Task followers: only the change is sent, people doing it are never picked, and the card line reads well. */
import { followerCandidates, followerChange, followersLine } from '../src/lib/tasks';

describe('followerChange', () => {
  it('sends only who was added and who was taken off', () => {
    expect(followerChange(['a', 'b'], ['b', 'c'])).toEqual({ add: ['c'], remove: ['a'] });
  });

  it('sends nothing when nothing changed, in any order', () => {
    expect(followerChange(['a', 'b'], ['b', 'a'])).toEqual({ add: [], remove: [] });
  });

  it('counts a repeated pick once', () => {
    expect(followerChange([], ['a', 'a'])).toEqual({ add: ['a'], remove: [] });
  });

  it('can clear every follower', () => {
    expect(followerChange(['a', 'b'], [])).toEqual({ add: [], remove: ['a', 'b'] });
  });
});

describe('followerCandidates', () => {
  const people = [{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Ravi' }, { id: 'c', name: 'Neha' }];

  it('leaves out anyone already doing the task (they hear about it anyway)', () => {
    expect(followerCandidates(people, [{ id: 'b' }]).map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('ignores a person with no id among the doers', () => {
    expect(followerCandidates(people, [{ id: null }])).toHaveLength(3);
  });
});

describe('followersLine', () => {
  it('says so when nobody follows it', () => {
    expect(followersLine(undefined)).toBe('Nobody yet');
    expect(followersLine([])).toBe('Nobody yet');
  });

  it('names up to two, then counts the rest', () => {
    expect(followersLine([{ name: 'Asha' }])).toBe('Asha');
    expect(followersLine([{ name: 'Asha' }, { name: 'Ravi' }])).toBe('Asha, Ravi');
    expect(followersLine([{ name: 'Asha' }, { name: 'Ravi' }, { name: 'Neha' }, { name: 'Joy' }])).toBe('Asha, Ravi +2');
  });
});
