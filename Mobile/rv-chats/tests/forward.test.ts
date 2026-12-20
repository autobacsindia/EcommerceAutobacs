import { forwardTargets, MAX_FORWARD } from '../src/lib/forward';
import { chan } from './fixtures';

describe('forward targets', () => {
  const list = [
    chan({ id: 'a', name: 'Sales', lastMessageAt: '2026-12-01T00:00:00.000Z' }),
    chan({ id: 'b', name: 'Priya Nair', lastMessageAt: '2026-12-03T00:00:00.000Z' }),
    chan({ id: 'c', name: 'Accounts', lastMessageAt: '2026-12-02T00:00:00.000Z' }),
  ];
  test('newest chat first, search by name, original list untouched', () => {
    expect(forwardTargets(list, '').map((c) => c.id)).toEqual(['b', 'c', 'a']);
    expect(forwardTargets(list, ' acc ').map((c) => c.id)).toEqual(['c']);
    expect(list.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });
  test('the WhatsApp limit of five chats', () => {
    expect(MAX_FORWARD).toBe(5);
  });
});
