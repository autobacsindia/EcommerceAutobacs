import { createHttp, ApiError, type TokenPair, type TokenStore } from '../src/api/http';
import { createSprocketApi, sprocketPaths, type SprocketEvent, type SprocketRef } from '../src/api/sprocket';
import { applyEvent, endTurn, parseSse, refTarget, startTurn, streamingText, toBlocks, type ChatState } from '../src/lib/sprocket';
import { accessFor } from '../src/lib/roles';

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const usage = { used: 4, cap: 40, remaining: 36 };
const EMPTY: ChatState = { turns: [], conversationId: null, usage: null, off: false };

describe('parseSse', () => {
  test('whole events are returned, the unfinished tail is kept, pings and bad JSON are skipped', () => {
    const buf = `: ping\n\n${sse('delta', { text: 'Hi' })}event: delta\ndata: {bad\n\n${sse('tool', { label: 'Looking' })}event: done\ndata: {"conv`;
    const { events, rest } = parseSse(buf);
    expect(events).toEqual([{ event: 'delta', data: { text: 'Hi' } }, { event: 'tool', data: { label: 'Looking' } }]);
    expect(rest).toBe('event: done\ndata: {"conv');
  });
  test('CRLF line endings parse the same', () => {
    expect(parseSse('event: delta\r\ndata: {"text":"a"}\r\n\r\n').events).toEqual([{ event: 'delta', data: { text: 'a' } }]);
  });
});

describe('the conversation reducer', () => {
  test('a turn: thinking → tool → text → done with the server ids, refs and usage', () => {
    let s = startTurn(EMPTY, 'What first?');
    expect(s.turns).toEqual([{ role: 'user', text: 'What first?' }, { role: 'assistant', text: '', pending: true, activity: 'Thinking' }]);
    s = applyEvent(s, { event: 'tool', data: { label: 'Looking at your tasks' } });
    expect(s.turns[1].activity).toBe('Looking at your tasks');
    s = applyEvent(s, { event: 'delta', data: { text: 'Call ' } });
    s = applyEvent(s, { event: 'delta', data: { text: 'Mr Nair' } });
    expect(s.turns[1]).toMatchObject({ text: 'Call Mr Nair', pending: true, activity: undefined });
    const refs: SprocketRef[] = [{ key: 'ref_1', type: 'task', id: 't1', label: 'T-1' }];
    s = applyEvent(s, { event: 'done', data: { conversationId: 'c9', messageId: 'm9', refs, usage } });
    expect(s).toMatchObject({ conversationId: 'c9', usage });
    expect(s.turns[1]).toMatchObject({ id: 'm9', refs, pending: false, text: 'Call Mr Nair' });
    // Already closed: a late "dropped" does nothing.
    expect(endTurn(s)).toEqual(s);
  });
  test('done may replace the text (the server removed something)', () => {
    let s = applyEvent(startTurn(EMPTY, 'q'), { event: 'delta', data: { text: 'draft' } });
    s = applyEvent(s, { event: 'done', data: { conversationId: 'c', messageId: null, refs: [], replaceText: 'final', usage } });
    expect(s.turns[1].text).toBe('final');
  });
  test('an error shows the server message, marks the turn failed, and `off` is remembered', () => {
    const s = applyEvent(startTurn(EMPTY, 'q'), { event: 'error', data: { message: 'Sprocket is switched off.', off: true } });
    expect(s.turns[1]).toMatchObject({ failed: true, pending: false, text: 'Sprocket is switched off.' });
    expect(s.off).toBe(true);
  });
  test('a stream that ends with no done / error is shown as dropped, keeping what arrived', () => {
    expect(endTurn(startTurn(EMPTY, 'q')).turns[1]).toMatchObject({ failed: true, pending: false, text: 'The connection dropped. Please try again.' });
    const part = applyEvent(startTurn(EMPTY, 'q'), { event: 'delta', data: { text: 'Half' } });
    expect(endTurn(part).turns[1]).toMatchObject({ failed: true, text: 'Half' });
  });
  test('an event with no open conversation is ignored', () => {
    expect(applyEvent(EMPTY, { event: 'delta', data: { text: 'x' } }).turns).toEqual([]);
  });
});

describe('answer text', () => {
  const refs: SprocketRef[] = [{ key: 'ref_1', type: 'order', id: 'o1', label: 'AB-1' }];
  test('paragraphs, bullets, bold; a known marker becomes a ref, an invented one vanishes', () => {
    const blocks = toBlocks('# Today\n**Two** things [[ref_1]] and [[ref_9]].\n\n- first\n2. second', refs);
    expect(blocks).toEqual([
      { kind: 'p', parts: [
        { kind: 'text', text: 'Today\n', bold: false }, { kind: 'text', text: 'Two', bold: true }, { kind: 'text', text: ' things ', bold: false },
        { kind: 'ref', ref: refs[0] }, { kind: 'text', text: ' and ', bold: false }, { kind: 'text', text: '.', bold: false },
      ] },
      { kind: 'ul', items: [[{ kind: 'text', text: 'first', bold: false }], [{ kind: 'text', text: 'second', bold: false }]] },
    ]);
  });
  test('a half-typed marker is hidden while streaming', () => {
    expect(streamingText('See order [[ref_')).toBe('See order ');
    expect(streamingText('See [[ref_1]] now')).toBe('See [[ref_1]] now');
  });
});

describe('where a link opens (only screens this person has)', () => {
  const staff = (team: string, extra: object = {}) => accessFor({ role: 'staff', staff: { team, teamLabel: team, isHead: false, canSell: false, ...extra } as never });
  const order: SprocketRef = { key: 'ref_1', type: 'order', id: 'o1', label: 'AB-1' };
  test('orders: the work view for the working teams, the seller page for a seller, nothing for a team with no orders', () => {
    expect(refTarget(order, staff('accounts'), null)).toEqual({ kind: 'order', id: 'o1', list: 'processing' });
    expect(refTarget(order, staff('sales', { canSell: true }), null)).toEqual({ kind: 'order', id: 'o1', list: 'mine' });
    expect(refTarget(order, staff('sales', { canSell: true, isHead: true }), null)).toEqual({ kind: 'order', id: 'o1', list: 'processing' });
    expect(refTarget(order, staff('marketing', { isHead: true }), null)).toEqual({ kind: 'order', id: 'o1', list: 'processing' });
    expect(refTarget(order, staff('developer'), null)).toBeNull();
  });
  test('tasks for everyone; website leads only for GTM; an odd id is never a route', () => {
    expect(refTarget({ key: 'r', type: 'task', id: 't1', label: 'T' }, staff('developer'), null)).toEqual({ kind: 'screen', pathname: '/tasks/[id]', id: 't1' });
    expect(refTarget({ key: 'r', type: 'lead', id: 'l1', label: 'L' }, staff('sales'), null)).toEqual({ kind: 'screen', pathname: '/leads/[id]', id: 'l1' });
    expect(refTarget({ key: 'r', type: 'lead', id: 'l1', label: 'L' }, staff('accounts'), null)).toBeNull();
    expect(refTarget({ key: 'r', type: 'task', id: '../login', label: 'T' }, staff('sales'), null)).toBeNull();
    expect(refTarget({ key: 'r', type: 'task', label: 'T' }, staff('sales'), null)).toBeNull();
  });
  test('fixed paths: Meta leads → the Leads tab; a product → the website only when its https address is configured; anything else → no link', () => {
    expect(refTarget({ key: 'r', href: '/team/meta-leads', label: 'M' }, staff('sales'), null)).toEqual({ kind: 'tab', pathname: '/leads' });
    expect(refTarget({ key: 'r', href: '/team/meta-leads', label: 'M' }, staff('accounts'), null)).toBeNull();
    const product: SprocketRef = { key: 'r', href: '/products/thar-roof-rack', label: 'Roof rack' };
    expect(refTarget(product, staff('sales'), null)).toBeNull();
    expect(refTarget(product, staff('sales'), 'http://shop.test')).toBeNull();
    expect(refTarget(product, staff('sales'), 'https://shop.test/')).toEqual({ kind: 'web', url: 'https://shop.test/products/thar-roof-rack' });
    expect(refTarget({ key: 'r', href: '/products/../admin', label: 'x' }, staff('sales'), 'https://shop.test')).toBeNull();
    expect(refTarget({ key: 'r', href: 'https://evil.test/products/x', label: 'x' }, staff('sales'), 'https://shop.test')).toBeNull();
    expect(refTarget({ key: 'r', href: '/admin/users', label: 'x' }, staff('sales'), 'https://shop.test')).toBeNull();
  });
});

describe('Sprocket API', () => {
  type Reply = { status: number; body?: unknown; raw?: string; chunks?: string[] };
  function harness(replies: Record<string, Reply[]>) {
    let saved: TokenPair = { accessToken: 'tok', refreshToken: 'r1', signedIn: true };
    const tokens: TokenStore = { load: async () => saved, save: async (p) => void (saved = p) };
    const calls: { path: string; method: string; headers: Record<string, string>; body?: string }[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://api.test/api/v1', '');
      calls.push({ path, method: (init.method as string) ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined });
      const queue = replies[path] ?? [];
      const r = queue.length > 1 ? queue.shift()! : queue[0];
      if (!r) throw new Error(`unexpected call ${path}`);
      const text = r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body));
      const res: Record<string, unknown> = { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => text };
      if (r.chunks) {
        const left = r.chunks.map((c) => new TextEncoder().encode(c));
        res.body = { getReader: () => ({ read: async () => (left.length ? { done: false, value: left.shift() } : { done: true, value: undefined }) }) };
      }
      return res as unknown as Response;
    }) as unknown as typeof fetch;
    const signedOut = jest.fn();
    const http = createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens, onSignedOut: signedOut });
    return { api: createSprocketApi(http), calls, signedOut };
  }
  const done = { conversationId: 'c1', messageId: 'm1', refs: [], usage };

  test('a chat turn posts { message, conversationId } once, as an event stream with the Bearer login', async () => {
    const h = harness({ [sprocketPaths.chat]: [{ status: 200, raw: sse('status', { phase: 'thinking' }) + sse('delta', { text: 'Hi' }) + sse('done', done) }] });
    const events: SprocketEvent[] = [];
    await h.api.chat({ message: 'What first?', conversationId: null }, (e) => events.push(e));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ path: '/staff/sprocket/chat/stream', method: 'POST' });
    expect(h.calls[0].headers).toMatchObject({ Authorization: 'Bearer tok', Accept: 'text/event-stream', 'X-Client': 'rv-workspace' });
    expect(JSON.parse(h.calls[0].body!)).toEqual({ message: 'What first?', conversationId: null });
    expect(events.map((e) => e.event)).toEqual(['status', 'delta', 'done']);
  });

  test('where the body can be read as a stream, events split across chunks still arrive whole and in order', async () => {
    const all = sse('delta', { text: 'A' }) + sse('delta', { text: 'B' }) + sse('done', done);
    const h = harness({ [sprocketPaths.chat]: [{ status: 200, chunks: [all.slice(0, 20), all.slice(20, 61), all.slice(61)] }] });
    const events: SprocketEvent[] = [];
    await h.api.chat({ message: 'q', conversationId: 'c1' }, (e) => events.push(e));
    expect(events).toEqual([{ event: 'delta', data: { text: 'A' } }, { event: 'delta', data: { text: 'B' } }, { event: 'done', data: done }]);
  });

  test('a refusal (too many, too long) throws the server sentence and is not sent again', async () => {
    const h = harness({ [sprocketPaths.chat]: [{ status: 429, body: { success: false, message: 'Sprocket needs a short breather. Try again in a minute.' } }] });
    await expect(h.api.chat({ message: 'q', conversationId: null }, () => undefined)).rejects.toMatchObject({ status: 429, message: 'Sprocket needs a short breather. Try again in a minute.' });
    expect(h.calls).toHaveLength(1);
  });

  test('401 → one refresh → the question is sent again once; a refused refresh signs out', async () => {
    const ok = harness({
      [sprocketPaths.chat]: [{ status: 401, body: {} }, { status: 200, raw: sse('done', done) }],
      '/auth/refresh': [{ status: 200, body: { accessToken: 'new', refreshToken: 'r2' } }],
    });
    const events: SprocketEvent[] = [];
    await ok.api.chat({ message: 'q', conversationId: null }, (e) => events.push(e));
    expect(ok.calls.map((c) => c.path)).toEqual([sprocketPaths.chat, '/auth/refresh', sprocketPaths.chat]);
    expect(ok.calls[2].headers.Authorization).toBe('Bearer new');
    expect(events).toHaveLength(1);

    const dead = harness({ [sprocketPaths.chat]: [{ status: 401, body: {} }], '/auth/refresh': [{ status: 401, body: {} }] });
    const err = await dead.api.chat({ message: 'q', conversationId: null }, () => undefined).then(() => null, (e: ApiError) => e);
    expect(err).toMatchObject({ status: 401, code: 'SIGNED_OUT' });
    expect(dead.signedOut).toHaveBeenCalledTimes(1);
  });

  test('reads, refresh and feedback use the panel paths and shapes', async () => {
    const h = harness({
      [sprocketPaths.status]: [{ status: 200, body: { success: true, enabled: true, greeting: 'Hi', usage } }],
      [sprocketPaths.briefing]: [{ status: 200, body: { enabled: true, text: 'x', refs: [], generatedAt: 'now', cached: true } }],
      [sprocketPaths.refresh]: [{ status: 200, body: { enabled: true, text: 'y', refs: [], generatedAt: 'now', cached: false } }],
      [sprocketPaths.conversation]: [{ status: 200, body: { conversationId: null, messages: [] } }],
      [sprocketPaths.feedback]: [{ status: 200, body: { success: true } }],
    });
    await h.api.status(); await h.api.briefing(); await h.api.refreshBriefing(); await h.api.conversation();
    await h.api.feedback('c1', 'm1', null);
    expect(h.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /staff/sprocket/status', 'GET /staff/sprocket/briefing', 'POST /staff/sprocket/briefing/refresh',
      'GET /staff/sprocket/conversation', 'POST /staff/sprocket/feedback',
    ]);
    expect(JSON.parse(h.calls[2].body!)).toEqual({});
    expect(JSON.parse(h.calls[4].body!)).toEqual({ conversationId: 'c1', messageId: 'm1', feedback: null });
  });
});
