/**
 * The panel refreshes work lists without a reload:
 *   - a `work` ping on the live stream → bell + tasks/projects/hot soup/approvals refetch (once per burst);
 *   - a chat `message` → the channel list behind the chat badge refetches;
 *   - the bell's poll comes back changed → work lists refetch (not on its first load, not when unchanged);
 *   - the stream reconnecting (not its first connect) or coming back to the tab after a while → refresh;
 *   - only queries on screen refetch.
 */
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ChatStreamEvent, ChatStreamListener } from '@/hooks/useChatStream';
import { chatKeys, notificationKeys, taskKeys } from '@/hooks/queries/keys';
import { soupKeys } from '@/components/hotSoup/keys';
import { hrKeys } from '@/lib/hr/keys';
import LiveWorkSync, { AWAY_MS, CHAT_DEBOUNCE_MS, WORK_DEBOUNCE_MS, bellFingerprint } from './LiveWorkSync';

let listener: ChatStreamListener | null = null;
jest.mock('@/hooks/useChatStream', () => ({
  useChatStream: (opts: ChatStreamListener & { enabled: boolean }) => { listener = opts.enabled ? opts : null; },
}));
let canChat = true;
jest.mock('@/hooks/queries/useTeamChat', () => ({ useCanChat: () => canChat }));

const counts: Record<string, number> = {};
let bell = { items: [{ key: 'tasks_due', count: 1 }], total: 1, alerts: [] as { id: string }[] };

function Watch({ name, queryKey, data }: { name: string; queryKey: readonly unknown[]; data?: () => unknown }) {
  useQuery({
    queryKey,
    queryFn: async () => { counts[name] = (counts[name] ?? 0) + 1; return data ? data() : name; },
    staleTime: Infinity,
  });
  return null;
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Watch name="tasks" queryKey={taskKeys.list({ view: 'mine' })} />
      <Watch name="soup" queryKey={soupKeys.mine()} />
      <Watch name="hr" queryKey={hrKeys.leaveInbox()} />
      <Watch name="bell" queryKey={notificationKeys.summary()} data={() => bell} />
      <Watch name="channels" queryKey={chatKeys.channels()} />
      <LiveWorkSync />
    </QueryClientProvider>,
  );
  return qc;
}

const flush = async (ms = 0) => { await act(async () => { jest.advanceTimersByTime(ms); await Promise.resolve(); }); await act(async () => {}); };
const send = (event: Partial<ChatStreamEvent>) => listener!.onMessage({ timestamp: Date.now(), type: 'x', ...event } as ChatStreamEvent);

beforeEach(() => {
  jest.useFakeTimers();
  for (const k of Object.keys(counts)) delete counts[k];
  bell = { items: [{ key: 'tasks_due', count: 1 }], total: 1, alerts: [] };
  canChat = true;
  listener = null;
});
afterEach(() => { jest.useRealTimers(); });

it('a task is given: one ping refreshes the bell, tasks and hot soup once, without a reload', async () => {
  setup();
  await flush();
  expect(counts).toMatchObject({ tasks: 1, soup: 1, bell: 1, channels: 1 });

  act(() => { send({ type: 'work' }); send({ type: 'work' }); send({ type: 'work' }); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ tasks: 2, soup: 2, bell: 2, channels: 1 });
});

it('an HR change refreshes the HR screens and nothing else; other work leaves them alone', async () => {
  setup();
  await flush();
  act(() => { send({ type: 'work', what: 'hr' }); send({ type: 'work', what: 'hr' }); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ hr: 2, tasks: 1, soup: 1, bell: 1 });
  act(() => { send({ type: 'work', what: 'inbox' }); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ hr: 2, tasks: 2, soup: 2, bell: 2 });
});

it('a chat message refreshes only the chat badge', async () => {
  setup();
  await flush();
  act(() => { send({ type: 'message' }); send({ type: 'message' }); send({ type: 'typing' }); });
  await flush(CHAT_DEBOUNCE_MS);
  expect(counts).toMatchObject({ tasks: 1, soup: 1, bell: 1, channels: 2 });
});

it('the bell poll changing refreshes the work lists; the same answer does not', async () => {
  const qc = setup();
  await flush();

  await act(async () => { await qc.refetchQueries({ queryKey: notificationKeys.summary() }); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ tasks: 1, soup: 1, bell: 2 });

  bell = { ...bell, items: [{ key: 'tasks_due', count: 2 }], total: 2 };
  await act(async () => { await qc.refetchQueries({ queryKey: notificationKeys.summary() }); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ tasks: 2, soup: 2, bell: 3 });
});

it('the stream reconnecting refreshes; its first connect does not', async () => {
  setup();
  await flush();
  act(() => { listener!.onConnect?.(); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts.tasks).toBe(1);
  act(() => { listener!.onConnect?.(); });
  await flush(WORK_DEBOUNCE_MS);
  expect(counts).toMatchObject({ tasks: 2, bell: 2 });
});

it('coming back to the tab after a while refreshes; a quick switch does not', async () => {
  setup();
  await flush();
  const setVis = (v: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };
  setVis('hidden'); act(() => { jest.advanceTimersByTime(1_000); }); setVis('visible');
  await flush(WORK_DEBOUNCE_MS);
  expect(counts.tasks).toBe(1);

  setVis('hidden'); act(() => { jest.advanceTimersByTime(AWAY_MS + 1); }); setVis('visible');
  await flush(WORK_DEBOUNCE_MS);
  expect(counts.tasks).toBe(2);
});

it('not a chat user (a customer): no stream listener', async () => {
  canChat = false;
  setup();
  await flush();
  expect(listener).toBeNull();
});

it('bellFingerprint ignores order, sees counts and new alerts', () => {
  expect(bellFingerprint(undefined)).toBeNull();
  const a = bellFingerprint({ total: 2, items: [{ key: 'a', count: 1 }, { key: 'b', count: 1 }], alerts: [{ id: '1' }] });
  expect(bellFingerprint({ total: 2, items: [{ key: 'b', count: 1 }, { key: 'a', count: 1 }], alerts: [{ id: '1' }] })).toBe(a);
  expect(bellFingerprint({ total: 2, items: [{ key: 'a', count: 1 }, { key: 'b', count: 1 }], alerts: [{ id: '2' }] })).not.toBe(a);
});
