import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { staffKeys } from '@/hooks/queries/keys';
import type { ChatStreamEvent, ChatStreamListener } from '@/hooks/useChatStream';
import { useLiveWhatsApp, LIVE_DEBOUNCE_MS } from './useLiveWhatsApp';

let listener: ChatStreamListener | null = null;
jest.mock('@/hooks/useChatStream', () => ({
  useChatStream: (l: ChatStreamListener) => { listener = l; },
}));

const ev = (e: Partial<ChatStreamEvent>) => ({ timestamp: Date.now(), type: 'whatsapp', ...e }) as ChatStreamEvent;

function setup() {
  const qc = new QueryClient();
  const spy = jest.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  renderHook(() => useLiveWhatsApp(), { wrapper });
  const keys = () => spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
  return { spy, keys };
}

beforeEach(() => { jest.useFakeTimers(); listener = null; });
afterEach(() => { jest.useRealTimers(); });

test('a burst of changes refetches each changed chat, the list and the summary once', () => {
  const { spy, keys } = setup();
  act(() => {
    listener!.onMessage!(ev({ phone: '919800000001' }));
    listener!.onMessage!(ev({ phone: '919800000001' }));
    listener!.onMessage!(ev({ phone: '919800000002' }));
  });
  expect(spy).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(LIVE_DEBOUNCE_MS); });
  expect(keys().sort()).toEqual([
    JSON.stringify(staffKeys.whatsappChat('919800000001')),
    JSON.stringify(staffKeys.whatsappChat('919800000002')),
    JSON.stringify(staffKeys.whatsappChatLists()),
    JSON.stringify(staffKeys.whatsappChatSummary()),
  ].sort());
});

test('other events and events without a phone are ignored', () => {
  const { spy } = setup();
  act(() => {
    listener!.onMessage!(ev({ type: 'message', phone: '919800000001' }));
    listener!.onMessage!(ev({ type: 'work' }));
    listener!.onMessage!(ev({}));
    jest.advanceTimersByTime(LIVE_DEBOUNCE_MS * 2);
  });
  expect(spy).not.toHaveBeenCalled();
});

test('a reconnect refreshes every WhatsApp query once; the first connect does not', () => {
  const { spy, keys } = setup();
  act(() => { listener!.onConnect!(); });
  expect(spy).not.toHaveBeenCalled();
  act(() => { listener!.onConnect!(); });
  expect(keys()).toEqual([JSON.stringify(staffKeys.whatsappChats())]);
});
