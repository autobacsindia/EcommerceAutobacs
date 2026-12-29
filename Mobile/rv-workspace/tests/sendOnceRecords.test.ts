import { ApiError } from '../src/api/http';
import { CHECK_FAILED, createSendGuard, NOT_SURE, sameWords, STILL_CHECKING, type SendJob } from '../src/lib/sendOnce';

const lost = () => new ApiError('No internet', 0, 'OFFLINE');

/** A server that keeps what it is sent. `arrive` = it saved; `answer` = the phone hears back. */
function server() {
  const saved: string[] = [];
  const s = { saved, sends: 0, arrive: true, answer: true, readable: true };
  const job = (what: string, extra: Partial<SendJob> = {}): SendJob => ({
    key: 'k', what,
    send: async () => { s.sends += 1; if (s.arrive) saved.push(what); if (!s.answer) throw lost(); },
    list: async () => { if (!s.readable) throw lost(); return saved.map((w, i) => (w === what ? `id${i}` : '')).filter(Boolean); },
    ...extra,
  });
  return { s, job };
}

test('two presses at once send one', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  expect(await Promise.all([g.run(job('hi')), g.run(job('hi'))])).toEqual(['sent', 'busy']);
  expect(s.sends).toBe(1);
});

test('the answer was lost but it was saved: found, never sent again', async () => {
  const { s, job } = server();
  s.answer = false;
  await expect(createSendGuard().run(job('hi'))).resolves.toBe('found');
  expect(s.sends).toBe(1);
});

test('lost and still offline: the next press reads first, and does not send what is already there', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  const j = job('hi', { send: async () => { s.sends += 1; s.saved.push('hi'); s.readable = false; throw lost(); } });
  await expect(g.run(j)).rejects.toThrow(NOT_SURE);
  expect(g.unsettled('k')).toBe('hi');
  await expect(g.run(j)).rejects.toThrow(CHECK_FAILED);
  expect(s.sends).toBe(1);
  s.readable = true;
  await expect(g.run(j)).resolves.toBe('found');
  expect(s.sends).toBe(1);
  expect(g.unsettled('k')).toBeNull();
});

test('lost and really not saved: the next press sends it', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  s.arrive = false; s.answer = false;
  await expect(g.run(job('hi'))).rejects.toThrow(NOT_SURE);
  s.arrive = true; s.answer = true;
  await expect(g.run(job('hi'))).resolves.toBe('sent');
  expect(s.saved).toEqual(['hi']);
});

test('work done later (a queued email) is not believed missing until it had time to arrive', async () => {
  const { s, job } = server();
  let now = 1000;
  const g = createSendGuard(() => now);
  s.arrive = false; s.answer = false;
  const j = () => job('hi', { settleMs: 120_000 });
  await expect(g.run(j())).rejects.toThrow(NOT_SURE);
  s.answer = true; now += 60_000;
  await expect(g.run(j())).rejects.toThrow(STILL_CHECKING);
  expect(s.sends).toBe(1);
  s.saved.push('hi'); // the worker got to it
  await expect(g.run(j())).resolves.toBe('found');
  expect(s.sends).toBe(1);
});

test('the same words already there from before are not taken for this one', async () => {
  const { s, job } = server();
  s.saved.push('ok');
  s.arrive = false; s.answer = false;
  await expect(createSendGuard().run(job('ok'))).rejects.toThrow(NOT_SURE);
});

test('a refusal is shown as it is and may be sent again', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  const no = new ApiError('A message is required.', 400);
  await expect(g.run(job('hi', { send: async () => { throw no; } }))).rejects.toBe(no);
  expect(g.unsettled('k')).toBeNull();
  await expect(g.run(job('hi'))).resolves.toBe('sent');
  expect(s.sends).toBe(1);
});

test('offline before anything was sent: nothing goes, nothing is left open', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  s.readable = false;
  await expect(g.run(job('hi'))).rejects.toMatchObject({ status: 0 });
  expect([s.sends, g.unsettled('k')]).toEqual([0, null]);
});

test('other words cannot settle or replace an open attempt', async () => {
  const { s, job } = server();
  const g = createSendGuard();
  s.arrive = false; s.answer = false;
  await expect(g.run(job('one'))).rejects.toThrow(NOT_SURE);
  await expect(g.run(job('two'))).rejects.toThrow(CHECK_FAILED);
  expect(s.sends).toBe(1);
});

test('text is compared without the escapes and spacing the server adds', () => {
  expect(sameWords('a &lt; b &amp; c\n\n d ')).toBe(sameWords('a < b & c d'));
  expect(sameWords(undefined)).toBe('');
});
