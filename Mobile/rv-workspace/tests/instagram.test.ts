/** Instagram chats on the phone: RV web's words, who may reply, and the endpoints. */
import { createGtmApi } from '../src/api/gtm';
import type { Http } from '../src/api/http';
import { dmBody, modeLine, whoWrote, whyNoReply, writtenByAi, type InstagramSummary } from '../src/lib/instagram';
import type { ChatMessage } from '../src/lib/whatsapp';

const msg = (o: Partial<ChatMessage>): ChatMessage => ({ id: 'm', dir: 'in', by: 'customer', text: '', type: 'text', state: 'answered', note: null, tools: [], at: '2026-12-26T05:00:00Z', ...o });

test('every Instagram call goes to the RV web endpoint; a reply carries its key', async () => {
  const calls: unknown[][] = [];
  const http = {
    get: async (p: string) => { calls.push(['GET', p]); return p.endsWith('/people') ? { people: [] } : { chat: { id: 'c1' } }; },
    post: async (p: string, b: unknown) => { calls.push(['POST', p, b]); return { outcome: 'sent', chat: { id: 'c1' } }; },
  } as unknown as Http;
  const api = createGtmApi(http);
  await api.dmSummary();
  expect(await api.dmPeople()).toEqual([]);
  expect(await api.dm('c/1')).toEqual({ id: 'c1' });
  expect(await api.dmAction('c1', 'pause')).toEqual({ id: 'c1' });
  await api.moveDm('c1', 'u2');
  expect((await api.sendDm('c1', 'Hello', 'key-1')).outcome).toBe('sent');
  const E = '/staff/instagram-chats';
  expect(calls).toEqual([
    ['GET', `${E}/summary`], ['GET', `${E}/people`], ['GET', `${E}/c%2F1`],
    ['POST', `${E}/c1/pause`, {}], ['POST', `${E}/c1/owner`, { userId: 'u2' }],
    ['POST', `${E}/c1/reply`, { text: 'Hello', clientKey: 'key-1' }],
  ]);
});

test('who may reply: the owner rule first, then the switch, then the 24-hour window', () => {
  const chat = (allowed: boolean, windowOpen: boolean) => ({ owner: { id: 'u', name: 'Asha' }, reply: { allowed, windowOpen, windowClosesAt: null } });
  expect(whyNoReply(chat(true, true), false)).toBeNull();
  expect(whyNoReply(chat(false, true), false)).toContain('Asha');
  expect(whyNoReply(chat(true, true), true)).toContain('switched off');
  expect(whyNoReply(chat(true, false), false)).toContain('24 hours');
  expect(whyNoReply({ ...chat(false, true), owner: null }, false)).toContain('someone else');
});

test('Instagram’s own automatic line is neither AI nor a person', () => {
  const auto = msg({ dir: 'out', by: 'system', staffName: 'Instagram', text: 'Hi' });
  expect(writtenByAi(auto)).toBe(false);
  expect(whoWrote(auto, 'Rexa')).toBe('Instagram, automatic');
  const ai = msg({ dir: 'out', by: 'assistant', text: 'Hi' });
  expect(writtenByAi(ai)).toBe(true);
  expect(whoWrote(ai, 'Rexa')).toBe('AI · Rexa');
});

test('no message is ever blank', () => {
  for (const type of ['deleted', 'reaction', 'opt_out', 'opt_in', 'image', 'story_mention', 'something_new']) expect(dmBody(msg({ type }))).not.toBe('');
  expect(dmBody(msg({ type: 'image' }))).toContain('Instagram app');
  expect(dmBody(msg({ text: 'Price?' }))).toBe('Price?');
});

test('the AI line shows only when staff must answer themselves', () => {
  const s = (mode: InstagramSummary['mode']): InstagramSummary => ({ mode, assistantName: 'Rexa', salesWaitMinutes: 5, pauseResumeHours: 12 });
  expect(modeLine(s('live'))).toBeNull();
  expect(modeLine(undefined)).toBeNull();
  for (const m of ['off', 'shadow', 'allowlist'] as const) expect(modeLine(s(m))).toBeTruthy();
});
