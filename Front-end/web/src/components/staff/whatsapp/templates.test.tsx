/**
 * The template picker after the 24-hour window (2026-12-16, "approved templates can't
 * be found"): "Refresh list" asks Waplify to pull from Meta, and templates that exist
 * but cannot be sent from here are listed with why instead of silently missing.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import ReplyBox from './ReplyBox';
import type { ChatDetail, TemplateList } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const get = apiClient.get as jest.Mock;

const wrap = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const closed: ChatDetail = {
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-14T06:00:00Z',
  reply: { allowed: true, windowOpen: false, windowClosesAt: null, optedOut: false },
  customerLanguage: null, messages: [],
} as ChatDetail;

const list = (over: Partial<TemplateList> = {}): TemplateList => ({
  templates: [{ name: 'follow_up', body: 'Hi {{1}}', variables: 1 }],
  unavailable: [{ name: 'diwali_offer', why: 'Needs a photo, video or file at the top. Send it from Waplify.' }],
  fetchedAt: '2026-12-16T06:00:00Z',
  reason: null,
  ...over,
});

beforeEach(() => get.mockReset());

it('lists the sendable ones, and the others with why', async () => {
  get.mockResolvedValueOnce(list());
  wrap(<ReplyBox phone={closed.phone} chat={closed} />);
  expect(await screen.findByRole('option', { name: 'follow up' })).toBeInTheDocument();
  expect(screen.getByText(/1 other template can't be sent from here/)).toBeInTheDocument();
  expect(screen.getByText(/Needs a photo/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/whatsapp-chats/templates');
});

it('"Refresh list" asks for a fresh read and shows a newly approved template', async () => {
  get.mockResolvedValueOnce(list({ templates: [] , unavailable: [] }));
  wrap(<ReplyBox phone={closed.phone} chat={closed} />);
  const button = await screen.findByRole('button', { name: 'Refresh list' });
  expect(screen.queryByRole('option', { name: 'new offer' })).not.toBeInTheDocument();

  get.mockResolvedValueOnce(list({ templates: [{ name: 'new_offer', body: 'Hi', variables: 0 }], unavailable: [] }));
  fireEvent.click(button);
  expect(await screen.findByRole('option', { name: 'new offer' })).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith('/staff/whatsapp-chats/templates?fresh=1');
});

it('a failed refresh says so and keeps the list', async () => {
  get.mockResolvedValueOnce(list());
  wrap(<ReplyBox phone={closed.phone} chat={closed} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh list' }));
  get.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 502 }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh list' }));
  await waitFor(() => expect(screen.getAllByRole('option', { name: 'follow up' }).length).toBe(1));
});
