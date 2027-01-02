/** "What happened so far?" on a customer chat: what the AI did meanwhile, and the summary on a button. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import apiClient from '@/lib/api-client';
import ChatCatchUp, { awayLine } from './ChatCatchUp';
import type { CatchUp, ChatAway } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const post = apiClient.post as jest.Mock;
const PATH = '/staff/whatsapp-chats/%2B919876543210';
const away: ChatAway = {
  aiReplies: 3, lastStaff: { name: 'Arun', at: '2027-01-02T04:10:00Z' },
  asked: { label: 'Product enquiry', summary: 'Confirm the 2012 fit', at: '2027-01-02T04:30:00Z' },
};
const summary: CatchUp = {
  customer: 'XUV500 2012, Kochi', wants: ['Lift kit'], discussed: [], promised: ['Arun: will share the price'], pending: ['Price from Arun'],
  unreadable: 2, at: '2027-01-02T04:40:00Z', current: true,
};
function Host({ start = null, showAsk = true }: { start?: CatchUp | null; showAsk?: boolean }) {
  const [catchUp, setCatchUp] = useState(start);
  return <ChatCatchUp path={PATH} aiName="Autobacs AI" away={away} catchUp={catchUp} showAsk={showAsk} onSaved={setCatchUp} />;
}
const show = (props = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><Host {...props} /></QueryClientProvider>,
);
beforeEach(() => post.mockReset().mockResolvedValue({ catchUp: summary }));

it('says what the AI did and asked for, without calling anything', () => {
  show();
  expect(screen.getByText(/Autobacs AI sent 3 replies since Arun last wrote/)).toBeInTheDocument();
  expect(screen.getByText(/asked the team: Product enquiry\. Confirm the 2012 fit/)).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it('the button reads the chat and lists what is pending and promised', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'What happened so far?' }));
  expect(await screen.findByText('Price from Arun')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith(`${PATH}/catch-up`, {});
  expect(screen.getByText('We promised')).toBeInTheDocument();
  expect(screen.queryByText('Already discussed')).not.toBeInTheDocument(); // nothing to list
  expect(screen.getByText(/2 replies were typed outside this panel/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Hide summary' }));
  expect(screen.queryByText('Price from Arun')).not.toBeInTheDocument();
});

it('a summary that is still good opens with no new call; an old one is made again', async () => {
  const { unmount } = show({ start: summary });
  fireEvent.click(screen.getByRole('button', { name: 'What happened so far?' }));
  expect(screen.getByText('Price from Arun')).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  unmount();
  show({ start: { ...summary, current: false, pending: ['Old item'] } });
  fireEvent.click(screen.getByRole('button', { name: 'What happened so far?' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Price from Arun')).toBeInTheDocument();
});

it('shows a failure plainly, and hides the request where the page already says it', async () => {
  post.mockRejectedValue(Object.assign(new Error('x'), { status: 504 }));
  show({ showAsk: false });
  expect(screen.queryByText(/asked the team/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'What happened so far?' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});

it('awayLine: silent when the AI sent nothing', () => {
  expect(awayLine(null, 'AI')).toBeNull();
  expect(awayLine({ ...away, aiReplies: 0 }, 'AI')).toBeNull();
  expect(awayLine({ ...away, aiReplies: 1, lastStaff: null }, 'AI')).toBe('AI sent 1 reply. Nobody from the team has written here yet.');
});
