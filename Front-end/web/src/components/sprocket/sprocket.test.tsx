import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SprocketText, { refHref, streamingText } from './SprocketText';
import SprocketChat, { QUICK_ACTIONS, CALL_ACTIONS, ON_CALL_STORAGE_KEY } from './SprocketChat';
import SprocketFactsAdmin, { isStale } from './SprocketFactsAdmin';
import { parseSse } from './sprocketApi';
import type { Viewer } from '@/lib/entityLinks';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
const del = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a), delete: (...a: unknown[]) => del(...a),
  },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({}) },
}));
const captureMessage = jest.fn();
jest.mock('@sentry/react', () => ({ captureMessage: (...a: unknown[]) => captureMessage(...a) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const mockUser = { role: 'staff', staff: { team: 'sales', isHead: false, active: true } };
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));

const sales: Viewer = { role: 'staff', team: 'sales', isHead: false, canSell: true };

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

/** A fetch Response whose body streams the given SSE text in two chunks. */
function sseResponse(text: string) {
  const enc = new TextEncoder();
  const mid = Math.floor(text.length / 2);
  const chunks = [text.slice(0, mid), text.slice(mid)];
  return {
    ok: true,
    status: 200,
    body: { getReader: () => ({ read: async () => (chunks.length ? { done: false, value: enc.encode(chunks.shift()) } : { done: true, value: undefined }) }) },
  };
}
const ev = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  put.mockReset();
  del.mockReset();
  window.localStorage.clear();
  captureMessage.mockReset();
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn();
});

describe('parseSse', () => {
  it('splits complete events, keeps the tail, skips pings and bad JSON', () => {
    const { events, rest } = parseSse(': ping\n\nevent: delta\ndata: {"text":"Hi"}\n\nevent: delta\ndata: {bad\n\nevent: done\ndata: {"conv');
    expect(events).toEqual([{ event: 'delta', data: { text: 'Hi' } }]);
    expect(rest).toBe('event: done\ndata: {"conv');
  });
});

describe('SprocketText links', () => {
  it('links only refs the server sent, through the viewer\'s own pages', () => {
    render(
      <SprocketText
        viewer={sales}
        text={'Call **Ravi** first [[ref_1]]. Fake one [[ref_9]]. Bad path [[ref_2]].\n\n• Seat cover [[ref_3]]'}
        refs={[
          { key: 'ref_1', label: 'lead Ravi', type: 'lead', id: 'a'.repeat(24), query: 'Ravi' },
          { key: 'ref_2', label: 'evil', href: 'https://evil.example/x' },
          { key: 'ref_3', label: 'Seat cover', href: '/products/seat-cover' },
        ]}
      />,
    );
    expect(screen.getByText('Ravi').tagName).toBe('STRONG');
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual(['Open lead Ravi', 'Open Seat cover']);
    expect(links[1].getAttribute('href')).toBe('/products/seat-cover');
    expect(screen.queryByText(/\[\[ref_/)).toBeNull();
    expect(screen.getByRole('list')).toBeTruthy();
  });

  it('refuses fixed paths outside the panel and product pages', () => {
    expect(refHref({ key: 'r', label: 'x', href: '/admin/orders/1' }, sales)).toBe('/admin/orders/1');
    expect(refHref({ key: 'r', label: 'x', href: '//evil.example' }, sales)).toBeNull();
    expect(refHref({ key: 'r', label: 'x', href: '/products/../../x' }, sales)).toBeNull();
    expect(refHref({ key: 'r', label: 'x', href: 'javascript:alert(1)' }, sales)).toBeNull();
  });

  it('renders a Markdown table with a header, right-aligned money and linked first cells', () => {
    const text = '**₹2,000 paid in November.**\n\n| Team | Payments | Total |\n|---|---|---|\n| Procurement [[ref_1]] | 1 | ₹1,200 |\n| Marketing | 1 | ₹800 |';
    render(<SprocketText text={text} refs={[{ key: 'ref_1', label: 'lead Ravi', type: 'lead', id: 'a'.repeat(24), query: 'Ravi' }]} viewer={sales} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Team', 'Payments', 'Total']);
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('₹1,200').className).toContain('text-right');
    expect(screen.getByRole('link', { name: 'Open lead Ravi' })).toBeTruthy();
    expect(screen.getByText('₹2,000 paid in November.').tagName).toBe('STRONG');
  });

  it('hides a half-typed marker while streaming', () => {
    expect(streamingText('Order ready [[ref_')).toBe('Order ready ');
    expect(streamingText('Done [[ref_1]]')).toBe('Done [[ref_1]]');
  });
});

describe('SprocketChat', () => {
  const route = (over: Record<string, unknown> = {}) => get.mockImplementation((url: string) => {
    if (url in over) return Promise.resolve(over[url]);
    if (url.endsWith('/status')) return Promise.resolve({ enabled: true, greeting: 'Good morning, Nevin!', usage: { used: 3, cap: 100, remaining: 97 } });
    if (url.endsWith('/briefing')) return Promise.resolve({ enabled: true, text: 'Good morning, Nevin! 4 tasks due today.', refs: [], generatedAt: '2026-12-04T03:00:00Z', cached: true });
    if (url.endsWith('/conversation')) return Promise.resolve({ conversationId: null, messages: [] });
    return Promise.reject(new Error(url));
  });

  it('shows "Sprocket is off" and nothing else when switched off', async () => {
    route({ '/staff/sprocket/status': { enabled: false, message: 'Sprocket is off right now.' } });
    wrap(<SprocketChat />);
    expect(await screen.findByText('Sprocket is off right now.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(get).not.toHaveBeenCalledWith('/staff/sprocket/briefing', expect.anything());
  });

  it('shows the greeting card, the chips and today\'s count', async () => {
    route();
    wrap(<SprocketChat />);
    expect(await screen.findByText(/4 tasks due today/)).toBeTruthy();
    for (const a of QUICK_ACTIONS) expect(screen.getByRole('button', { name: a.label })).toBeTruthy();
    expect(screen.getByText('97 of 100 messages left today')).toBeTruthy();
    // Inside the card's background; outside it, the page text showed through the counter on phones.
    expect(screen.getByTestId('sprocket-composer').contains(screen.getByText('97 of 100 messages left today'))).toBe(true);
  });

  it('a chip streams an answer, shows the tool step, then links and thumbs', async () => {
    route();
    post.mockResolvedValue({ success: true });
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(
      ev('status', { phase: 'thinking' })
      + ev('tool', { label: 'Ranking your leads' })
      + ev('delta', { text: 'Call Ravi first ' })
      + ev('delta', { text: '[[ref_1]].' })
      + ev('done', { conversationId: 'c'.repeat(24), messageId: 'm'.repeat(24), refs: [{ key: 'ref_1', label: 'lead Ravi', type: 'lead', id: 'a'.repeat(24), query: 'Ravi' }], usage: { used: 4, cap: 100, remaining: 96 } }),
    ));
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hot leads' }));
    expect(await screen.findByRole('link', { name: 'Open lead Ravi' })).toBeTruthy();
    expect(screen.getByText(QUICK_ACTIONS[1].prompt)).toBeTruthy();
    expect(screen.getByText('96 of 100 messages left today')).toBeTruthy();
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('/api/v1/staff/sprocket/chat/stream');
    expect(JSON.parse(init.body)).toEqual({ message: QUICK_ACTIONS[1].prompt, conversationId: null });

    fireEvent.click(screen.getByRole('button', { name: 'Helpful' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sprocket/feedback', { conversationId: 'c'.repeat(24), messageId: 'm'.repeat(24), feedback: 'up' }));
  });

  it('leaving for a linked page and coming back keeps the answers given since', async () => {
    route();
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(
      ev('delta', { text: 'Call Ravi first.' })
      + ev('done', { conversationId: 'c'.repeat(24), messageId: 'm'.repeat(24), refs: [], usage: { used: 4, cap: 100, remaining: 96 } }),
    ));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = <QueryClientProvider client={client}><SprocketChat /></QueryClientProvider>;
    const first = render(tree);
    fireEvent.click(await screen.findByRole('button', { name: 'Hot leads' }));
    expect(await screen.findByText('Call Ravi first.')).toBeTruthy();
    first.unmount(); // the person clicked a link and left
    render(tree); // ...and pressed Back
    expect(await screen.findByText('Call Ravi first.')).toBeTruthy();
    expect(screen.getByText(QUICK_ACTIONS[1].prompt)).toBeTruthy();
  });

  it('shows the server\'s friendly message when the day\'s cap is used up', async () => {
    route();
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(ev('error', { message: 'You have used all 100 Sprocket messages for today.', cap: true })));
    wrap(<SprocketChat />);
    const box = await screen.findByRole('textbox');
    fireEvent.change(box, { target: { value: 'status of order 1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/used all 100 Sprocket messages/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Helpful' })).toBeNull();
  });

  it('a dropped stream ends as a clear failure, not a spinner', async () => {
    route();
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(ev('delta', { text: 'Half an ans' })));
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('button', { name: 'My day' }));
    expect(await screen.findByText('Half an ans')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Writing…|Thinking…/)).toBeNull());
    expect(await screen.findByText(/connection dropped before Sprocket finished/)).toBeTruthy();
  });

  /** A Response whose body sends `text`, then the read rejects like a reset connection. */
  function brokenResponse(text: string) {
    const enc = new TextEncoder();
    let sent = false;
    return {
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => {
        if (!sent) { sent = true; return { done: false, value: enc.encode(text) }; }
        throw new TypeError('network error');
      } }) },
    };
  }

  // Regression (2026-12-09): the server finished and saved the answer, but the browser lost
  // the stream mid-answer. The read threw, and the page showed a bare "could not answer".
  it('a stream that breaks mid-answer shows the answer the server saved', async () => {
    const question = QUICK_ACTIONS[0].prompt;
    let saved = false;
    route();
    get.mockImplementation((url: string) => {
      if (url.endsWith('/conversation')) {
        return Promise.resolve(saved
          ? { conversationId: 'c'.repeat(24), messages: [
            { id: 'u'.repeat(24), role: 'user', text: question, at: new Date().toISOString() },
            { id: 'm'.repeat(24), role: 'assistant', text: 'Start with the Thar order.', refs: [], at: new Date().toISOString() },
          ] }
          : { conversationId: null, messages: [] });
      }
      if (url.endsWith('/status')) return Promise.resolve({ enabled: true, greeting: 'Hi', usage: { used: 3, cap: 100, remaining: 97 } });
      if (url.endsWith('/briefing')) return Promise.resolve({ enabled: true, text: 'Briefing.', refs: [], generatedAt: '2026-12-04T03:00:00Z', cached: true });
      return Promise.reject(new Error(url));
    });
    (global.fetch as jest.Mock).mockImplementation(async () => { saved = true; return brokenResponse(ev('delta', { text: 'Start with' })); });
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('button', { name: 'My day' }));
    expect(await screen.findByText('Start with the Thar order.')).toBeTruthy();
    expect(screen.queryByText(/could not answer|connection dropped/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Helpful' })).toBeTruthy();
    expect(captureMessage).toHaveBeenCalledWith('Sprocket chat stream dropped', expect.objectContaining({
      tags: { feature: 'sprocket', cause: 'threw' },
      extra: expect.objectContaining({ deltas: 1, error: 'TypeError' }),
    }));
    // Counts only: the question and the answer never reach the report.
    expect(JSON.stringify(captureMessage.mock.calls)).not.toMatch(/Thar|What should I do/);
  });

  it('a broken stream with nothing saved keeps the partial text and says the connection dropped', async () => {
    route();
    (global.fetch as jest.Mock).mockResolvedValue(brokenResponse(ev('delta', { text: 'Half an ans' })));
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('button', { name: 'My day' }));
    expect(await screen.findByText(/connection dropped before Sprocket finished/)).toBeTruthy();
    expect(screen.getByText(/Half an ans/)).toBeTruthy();
  });

  it('an old saved answer to the same question is not mistaken for this one', async () => {
    const question = QUICK_ACTIONS[0].prompt;
    route({ '/staff/sprocket/conversation': { conversationId: 'c'.repeat(24), messages: [
      { id: 'u'.repeat(24), role: 'user', text: question, at: '2026-12-01T03:00:00Z' },
      { id: 'm'.repeat(24), role: 'assistant', text: 'Last week\'s answer.', refs: [], at: '2026-12-01T03:00:05Z' },
    ] } });
    (global.fetch as jest.Mock).mockResolvedValue(brokenResponse(ev('status', { phase: 'thinking' })));
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('button', { name: 'My day' }));
    expect(await screen.findByText(/connection dropped before Sprocket finished/)).toBeTruthy();
  });
});

describe('Call mode', () => {
  const route = () => get.mockImplementation((url: string) => {
    if (url.endsWith('/status')) return Promise.resolve({ enabled: true, greeting: 'Hi', usage: { used: 3, cap: 100, remaining: 97 } });
    if (url.endsWith('/briefing')) return Promise.resolve({ enabled: true, text: 'Briefing for today.', refs: [], generatedAt: '2026-12-04T03:00:00Z', cached: true });
    if (url.endsWith('/conversation')) return Promise.resolve({ conversationId: null, messages: [] });
    return Promise.reject(new Error(url));
  });

  it('is off by default: the briefing and the day chips show, and messages go as normal chat', async () => {
    route();
    wrap(<SprocketChat />);
    const toggle = await screen.findByRole('switch', { name: /On a call/ });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(await screen.findByText('Briefing for today.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: CALL_ACTIONS[0].label })).toBeNull();
  });

  it('the toggle swaps in the call chips, hides the briefing, and sends mode "call"', async () => {
    route();
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(
      ev('delta', { text: '**Yes, cash on delivery is available.**\nSource: Cash on delivery' })
      + ev('done', { conversationId: 'c'.repeat(24), messageId: 'm'.repeat(24), refs: [], usage: { used: 4, cap: 100, remaining: 96 }, mode: 'call' }),
    ));
    wrap(<SprocketChat />);
    fireEvent.click(await screen.findByRole('switch', { name: /On a call/ }));
    expect(screen.getByRole('switch', { name: /On a call/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Call mode is on')).toBeTruthy();
    expect(screen.queryByText('Briefing for today.')).toBeNull();
    for (const a of CALL_ACTIONS) expect(screen.getByRole('button', { name: a.label })).toBeTruthy();
    expect(CALL_ACTIONS).toHaveLength(6);
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toMatch(/What did the customer ask/);

    fireEvent.click(screen.getByRole('button', { name: 'Cash on delivery' }));
    expect(await screen.findByText('Yes, cash on delivery is available.')).toBeTruthy();
    expect(screen.getByText('Yes, cash on delivery is available.').tagName).toBe('STRONG');
    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ message: CALL_ACTIONS[1].prompt, conversationId: null, mode: 'call' });
    // Same daily count as any message.
    expect(screen.getByText('96 of 100 messages left today')).toBeTruthy();
  });

  it('remembers the toggle in this browser, and turning it off goes back to normal chat', async () => {
    window.localStorage.setItem(ON_CALL_STORAGE_KEY, '1');
    route();
    (global.fetch as jest.Mock).mockResolvedValue(sseResponse(ev('done', { conversationId: 'c'.repeat(24), messageId: null, refs: [], usage: { used: 4, cap: 100, remaining: 96 } })));
    wrap(<SprocketChat />);
    const toggle = await screen.findByRole('switch', { name: /On a call/ });
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(toggle);
    expect(window.localStorage.getItem(ON_CALL_STORAGE_KEY)).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: 'My day' }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({ message: QUICK_ACTIONS[0].prompt, conversationId: null });
  });

  it('works when the browser blocks storage', async () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    route();
    wrap(<SprocketChat />);
    expect((await screen.findByRole('switch', { name: /On a call/ })).getAttribute('aria-checked')).toBe('false');
    spy.mockRestore();
  });
});

describe('SprocketFactsAdmin', () => {
  const sheet = (facts: unknown[]) => ({
    facts,
    topics: [{ value: 'delivery', label: 'Delivery time & charges' }, { value: 'cod', label: 'Cash on delivery' }],
    max: 200,
    staleDays: 90,
  });
  const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const old = new Date(Date.now() - 120 * 86_400_000).toISOString();

  it('lists the facts with owner team, and flags ones not checked for a long time', async () => {
    get.mockResolvedValue(sheet([
      { id: 'a'.repeat(24), topic: 'cod', question: 'COD?', answer: 'Yes, up to ₹5,000.', ownerTeam: 'operations', lastCheckedAt: recent, active: true },
      { id: 'b'.repeat(24), topic: 'delivery', question: 'Delivery time?', answer: '2–4 days.', ownerTeam: 'sales', lastCheckedAt: old, active: false },
    ]));
    wrap(<SprocketFactsAdmin />);
    expect(await screen.findByText('Yes, up to ₹5,000.')).toBeTruthy();
    expect(screen.getByText(/Cash on delivery · Operations/)).toBeTruthy();
    expect(screen.getByText(/Delivery time & charges · GTM · hidden from Sprocket/)).toBeTruthy();
    expect(screen.getByText(/over 90 days ago, please re-check/)).toBeTruthy();
    expect(isStale(old, 90)).toBe(true);
    expect(isStale(recent, 90)).toBe(false);
  });

  it('adds a fact through the server, then reloads the list', async () => {
    get.mockResolvedValue(sheet([]));
    post.mockResolvedValue({ fact: {} });
    wrap(<SprocketFactsAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Add a fact/ }));
    fireEvent.change(screen.getByLabelText(/Topic/), { target: { value: 'cod' } });
    fireEvent.change(screen.getByLabelText(/Customer's question/), { target: { value: ' Is COD available? ' } });
    fireEvent.change(screen.getByLabelText(/One-line answer/), { target: { value: 'Yes, up to ₹5,000.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add fact' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sprocket/facts', {
      topic: 'cod', question: 'Is COD available?', answer: 'Yes, up to ₹5,000.', ownerTeam: 'operations',
    }, { retries: 0 }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it('"Still true" and delete call the server; delete asks first', async () => {
    const id = 'a'.repeat(24);
    get.mockResolvedValue(sheet([{ id, topic: 'cod', question: 'COD?', answer: 'Yes.', ownerTeam: 'operations', lastCheckedAt: old, active: true }]));
    post.mockResolvedValue({ fact: {} });
    del.mockResolvedValue({ success: true });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    wrap(<SprocketFactsAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Still true/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/staff/sprocket/facts/${id}/checked`, {}, { retries: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete: COD?' }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete: COD?' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith(`/staff/sprocket/facts/${id}`, { retries: 0 }));
    confirm.mockRestore();
  });

  it('shows the server\'s reason when a save is refused', async () => {
    get.mockResolvedValue(sheet([]));
    post.mockRejectedValue(Object.assign(new Error('The sheet is full (200 facts).'), { status: 409 }));
    wrap(<SprocketFactsAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Add a fact/ }));
    fireEvent.change(screen.getByLabelText(/Customer's question/), { target: { value: 'Q' } });
    fireEvent.change(screen.getByLabelText(/One-line answer/), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add fact' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
