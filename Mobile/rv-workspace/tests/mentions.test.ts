import { insertMention, mentionIds, mentionQuery } from '../src/lib/mentions';

describe('mentions', () => {
  test('query only while typing a trailing @word', () => {
    expect(mentionQuery('hi @as')).toBe('as');
    expect(mentionQuery('@')).toBe('');
    expect(mentionQuery('mail me at a@b.com')).toBeNull();
    expect(mentionQuery('hi @asha done')).toBeNull();
  });
  test('insert replaces the typed part with the full name', () => {
    expect(insertMention('please check @as', 'Asha K')).toBe('please check @Asha K ');
    expect(insertMention('@r', 'Ravi')).toBe('@Ravi ');
  });
  test('only names still in the text are sent, once each', () => {
    const picked = [{ id: '1', name: 'Asha K' }, { id: '2', name: 'Ravi' }, { id: '1', name: 'Asha K' }];
    expect(mentionIds('hey @Asha K look', picked)).toEqual(['1']);
    expect(mentionIds('nobody', picked)).toEqual([]);
  });
});
