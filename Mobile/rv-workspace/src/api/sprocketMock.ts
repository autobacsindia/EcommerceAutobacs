/**
 * Demo Sprocket (EXPO_PUBLIC_WS_MOCK=1): canned answers, in memory, no model
 * call and nothing sent anywhere. The demo plays the server, daily cap included.
 */
import type { SprocketApi, SprocketBriefing, SprocketEvent, SprocketMessage, SprocketRef } from './sprocket';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CAP = 40;

export function createMockSprocketApi(): SprocketApi {
  let used = 3;
  let seq = 0;
  const messages: SprocketMessage[] = [];
  const usage = () => ({ used, cap: CAP, remaining: Math.max(0, CAP - used) });
  const refs: SprocketRef[] = [
    { key: 'ref_1', type: 'task', id: 't1', label: 'T-104 Call back Mr Nair' },
    { key: 'ref_2', type: 'order', id: 'o1', query: 'AB-24117', label: 'AB-24117' },
  ];
  const brief = (): SprocketBriefing => ({
    enabled: true, cached: true, generatedAt: new Date().toISOString(), refs,
    text: 'Good morning. **Two things first:**\n\n• One task is late: call back Mr Nair [[ref_1]]\n• Order AB-24117 is waiting on the supplier [[ref_2]]\n\nNothing else is due before lunch.',
  });
  return {
    async status() { await wait(150); return { enabled: true, greeting: 'Hello', usage: usage() }; },
    async briefing() { await wait(400); return brief(); },
    async refreshBriefing() { await wait(700); used += 1; return { ...brief(), cached: false }; },
    async conversation() { await wait(150); return { conversationId: messages.length ? 'c1' : null, messages: messages.map((m) => ({ ...m })) }; },
    async feedback(_c, messageId, feedback) {
      await wait(100);
      const m = messages.find((x) => x.id === messageId);
      if (m) m.feedback = feedback;
    },
    async chat(body, onEvent, signal) {
      const emit = (e: SprocketEvent) => { if (!signal?.aborted) onEvent(e); };
      if (used >= CAP) { emit({ event: 'error', data: { message: 'You have used today’s messages. Sprocket is back tomorrow.', cap: true } }); return; }
      used += 1;
      emit({ event: 'status', data: { phase: 'thinking' } });
      await wait(400);
      emit({ event: 'tool', data: { label: 'Looking at your tasks' } });
      await wait(500);
      const answer = 'Start with the late one: **call back Mr Nair** [[ref_1]]. Then check order AB-24117 [[ref_2]] — the supplier promised it for today.';
      for (const word of answer.split(' ')) {
        if (signal?.aborted) return;
        emit({ event: 'delta', data: { text: `${word} ` } });
        await wait(25);
      }
      seq += 1;
      const id = `m${seq}`;
      messages.push({ role: 'user', text: body.message }, { id, role: 'assistant', text: answer, refs, feedback: null });
      emit({ event: 'done', data: { conversationId: 'c1', messageId: id, refs, usage: usage() } });
    },
  };
}
