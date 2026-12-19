/**
 * Live 2026-12-19: WhatsApp (Waplify) did not answer a panel reply in time. The message
 * may still go out, so the box must not keep it ready for one more click (a second copy
 * to the customer). A plain failure keeps the text so it can be fixed and sent again.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import ReplyBox from './ReplyBox';
import type { ChatDetail } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const post = apiClient.post as jest.Mock;

const wrap = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const chat: ChatDetail = {
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-19T05:00:00Z',
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  customerLanguage: { code: 'en', name: 'English' }, messages: [],
};
const box = () => screen.getByLabelText('Your reply') as HTMLTextAreaElement;
const CHECKING = 'WhatsApp was slow to answer. Checking whether it went out (up to 3 minutes): please do not send it again yet.';

beforeEach(() => post.mockReset());

it('WhatsApp was slow: the box is cleared and the note says to wait — no error, no ready-to-resend text', async () => {
  post.mockRejectedValueOnce(Object.assign(new Error(CHECKING), { status: 502, rawData: { success: false, message: CHECKING, outcome: 'failed', checking: true } }));
  wrap(<ReplyBox phone={chat.phone} chat={chat} />);
  fireEvent.change(box(), { target: { value: 'sure' } });
  fireEvent.click(screen.getByRole('button', { name: /Send on WhatsApp/ }));
  expect(await screen.findByText(CHECKING)).toBeInTheDocument();
  expect(box().value).toBe('');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
});

it('WhatsApp refused it: the text stays, with the reason as an error', async () => {
  const message = 'Not sent: the 24-hour window has closed. Send an approved template instead.';
  post.mockRejectedValueOnce(Object.assign(new Error(message), { status: 502, rawData: { success: false, message, outcome: 'failed', checking: false } }));
  wrap(<ReplyBox phone={chat.phone} chat={chat} />);
  fireEvent.change(box(), { target: { value: 'sure' } });
  fireEvent.click(screen.getByRole('button', { name: /Send on WhatsApp/ }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/24-hour window/));
  expect(box().value).toBe('sure');
});
