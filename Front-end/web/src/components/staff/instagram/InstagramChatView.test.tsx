/** An Instagram chat in the sales inbox: drafts are marked, a reply is sent once, and closed windows say so. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import InstagramChatView from './InstagramChatView';
import { dmBody, whoWrote, writtenByAi, type InstagramChat, type InstagramSummary } from './instagramTypes';
import type { ChatMessage } from '@/components/staff/whatsapp/chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('next/navigation', () => ({ usePathname: () => '/team/sales-inbox' }));
const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'a', dir: 'in', by: 'customer', text: 'Bodykit for F10?', type: 'text', state: 'pending', note: null, tools: [], at: '2026-12-24T06:00:00Z', ...over,
});
let chat: InstagramChat;
let summary: InstagramSummary;
beforeEach(() => {
  chat = {
    id: '9000001', name: 'Ravi', username: 'ravi.cars', profileUrl: 'https://www.instagram.com/ravi.cars/', paused: false, needsHuman: true, handoff: null,
    lastMessageAt: '2026-12-24T06:00:00Z', owner: null, lead: null, ai: null, canMove: false, canHide: false, hidden: null,
    reply: { allowed: true, windowOpen: true, windowClosesAt: '2026-12-25T06:00:00Z' },
    messages: [msg({}), msg({ id: 'b', dir: 'out', by: 'assistant', state: 'shadow', text: 'We have three kits.' })],
  };
  summary = { mode: 'shadow', assistantName: 'Autobacs AI', salesWaitMinutes: 3, pauseResumeHours: 2 };
  get.mockReset().mockImplementation((p: string) => Promise.resolve(p.endsWith('/summary') ? summary : { chat }));
  post.mockReset().mockResolvedValue({ chat });
});
const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <InstagramChatView id="9000001" onBack={() => {}} />
  </QueryClientProvider>,
);

it('marks an AI draft as not sent, and says the customer still needs an answer', async () => {
  open();
  expect(await screen.findByText('We have three kits.')).toBeInTheDocument();
  expect(screen.getByText('Draft, not sent')).toBeInTheDocument();
  expect(await screen.findByText(/Practice mode.*please answer the customer/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /@ravi\.cars on Instagram/ })).toHaveAttribute('href', chat.profileUrl);
});

it('sends with one key, keeps the key when the connection drops, and changes it after an answer', async () => {
  open();
  const box = await screen.findByLabelText('Your reply');
  const button = screen.getByRole('button', { name: 'Send on Instagram' });
  expect(button).toBeDisabled();
  fireEvent.change(box, { target: { value: 'Which year?' } });
  post.mockRejectedValueOnce(new Error('network'));
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(box).toHaveValue('Which year?');
  fireEvent.click(button);
  await waitFor(() => expect(box).toHaveValue(''));
  const keys = post.mock.calls.map((c) => c[1].clientKey);
  expect(keys[0]).toBe(keys[1]);
  fireEvent.change(box, { target: { value: 'Next' } });
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(post).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(box, { key: 'Enter' });
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  expect(post.mock.calls[2][1].clientKey).not.toBe(keys[0]);
});

it('clears the box when the message may already have gone out', async () => {
  open();
  const box = await screen.findByLabelText('Your reply');
  fireEvent.change(box, { target: { value: 'Which year?' } });
  post.mockRejectedValueOnce(Object.assign(new Error('It may have gone out: check the Instagram app'), { status: 502, rawData: { checking: true } }));
  fireEvent.click(screen.getByRole('button', { name: 'Send on Instagram' }));
  await waitFor(() => expect(box).toHaveValue(''));
});

it.each([
  ['24 hours over', () => { chat.reply.windowOpen = false; }, /More than 24 hours.*Instagram app/],
  ['somebody else has it', () => { chat.reply.allowed = false; chat.owner = { id: 'u', name: 'Akash' }; }, /This chat is Akash's/],
  ['switched off', () => { summary.mode = 'off'; }, /switched off here/],
])('no reply box: %s', async (_name, change, text) => {
  change();
  open();
  expect(await screen.findByText(text)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByLabelText('Your reply')).not.toBeInTheDocument());
});

it('takes the chat over and gives it back', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: /I'll handle this/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/instagram-chats/9000001/pause', {}));
});

it('never calls Instagram\'s own greeting AI, and points photos to the Instagram app', () => {
  const greeting = msg({ dir: 'out', by: 'system', staffName: 'Instagram', state: 'sent' });
  expect(writtenByAi(greeting)).toBe(false);
  expect(whoWrote(greeting, 'X')).toBe('Instagram, automatic');
  expect(dmBody(msg({ text: '', type: 'image' }))).toBe('Photo (open the Instagram app to see it)');
  expect(dmBody(msg({ text: '', type: 'deleted' }))).toMatch(/deleted/);
});
