import { assignable, canChange, hasReacted, putComment } from '../src/lib/comments';

const c = (id: string, extra = {}) => ({ id, by: { id: 'u', name: 'A' }, text: id, createdAt: '', deleted: false, mine: true, mentions: [], files: [], ...extra });

describe('task comments', () => {
  test('may be changed only inside the server’s window', () => {
    const until = '2026-12-29T10:15:00Z';
    expect(canChange({ deleted: false, editableUntil: until }, Date.parse('2026-12-29T10:14:00Z'))).toBe(true);
    expect(canChange({ deleted: false, editableUntil: until }, Date.parse('2026-12-29T10:16:00Z'))).toBe(false);
    expect(canChange({ deleted: true, editableUntil: until }, 0)).toBe(false);
    expect(canChange({ deleted: false, editableUntil: null })).toBe(false);
  });
  test('the server’s copy takes the place of the old one only', () => {
    const d = { pages: [{ comments: [c('1'), c('2')], nextBefore: null }], pageParams: [null] };
    const next = putComment(c('2', { text: 'new' }))(d)!;
    expect(next.pages[0].comments.map((x) => x.text)).toEqual(['1', 'new']);
    expect(putComment(c('2'))(undefined)).toBeUndefined();
  });
  test('reactions and who a comment can go to', () => {
    expect(hasReacted({ reactions: [{ emoji: '👍', count: 2, mine: false, names: [] }] }, '👍')).toBe(false);
    expect(assignable({ people: [{ id: 'b', name: 'B' }, { id: 'm', name: 'Me' }], me: { id: 'm', name: 'Me' } }).map((p) => p.name)).toEqual(['Me (me)', 'B']);
  });
});
