import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import InstagramAutoDmPage, { dmLength } from './InstagramAutoDmPage';

/**
 * Instagram auto-DM screen: shows the setup state, the rules and the DM log as the
 * server recorded them, and saves a rule only through the API (never optimistically).
 */

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock; patch: jest.Mock };

const rule = {
  id: 'r1', name: 'Player price', keywords: ['price', 'rate'], matchMode: 'contains', mediaIds: [],
  message: 'Here are the details', link: 'https://autobacsindia.com/p', active: true, createdAt: '', updatedAt: '',
};
const logPage = {
  rows: [
    { id: 'l1', commentId: 'c1', mediaId: 'm1', username: 'car_fan', comment: 'price?', keyword: 'price', ruleName: 'Player price', status: 'sent', reason: null, errorCode: null, attempts: 1, at: '2026-12-18T05:00:00Z', sentAt: '2026-12-18T05:00:01Z', leadId: 'lead1', leadError: null },
    { id: 'l2', commentId: 'c2', mediaId: 'm1', username: 'other', comment: 'rate pls', keyword: 'rate', ruleName: 'Player price', status: 'failed', reason: 'Instagram login expired or was removed. Renew the access token (see the setup guide).', errorCode: '190', attempts: 1, at: '2026-12-18T06:00:00Z', sentAt: null, leadId: 'lead2', leadError: null },
  ],
  nextCursor: null,
  counts: { sent: 1, failed: 1, skipped: 0, retrying: 0, sending: 0 },
};

function respond(status = { enabled: false, hasAppSecret: true, hasVerifyToken: true, hasUserId: true, hasAccessToken: false, ready: false }) {
  api.get.mockImplementation((url: string) => {
    if (url.startsWith('/instagram-autodm/status')) return Promise.resolve({ status });
    if (url.startsWith('/instagram-autodm/rules')) return Promise.resolve({ rules: [rule] });
    if (url.startsWith('/instagram-autodm/log')) return Promise.resolve(logPage);
    if (url.startsWith('/instagram-autodm/media')) return Promise.resolve({ media: [], nextCursor: null, error: null });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><InstagramAutoDmPage /></QueryClientProvider>);
}

beforeEach(() => { api.get.mockReset(); api.post.mockReset(); api.patch.mockReset(); respond(); });

it('says plainly when it is switched off and what is missing', async () => {
  renderPage();
  expect(await screen.findByText(/Switched off — no DMs go out yet/)).toBeInTheDocument();
  expect(screen.getByText(/Missing on the server: access token/)).toBeInTheDocument();
});

it('shows the rules and the log with the failure reason', async () => {
  renderPage();
  expect(await screen.findByText('Player price', { selector: 'p' , exact: false })).toBeInTheDocument();
  expect(screen.getByText(/all posts and reels/)).toBeInTheDocument();
  expect(await screen.findByText('@car_fan')).toBeInTheDocument();
  expect(screen.getByText(/login expired/)).toBeInTheDocument();
  expect(screen.getByText(/\(code 190\)/)).toBeInTheDocument();
  expect(screen.getAllByText('Added to GTM leads')).toHaveLength(2);
});

it('switching a rule off goes through the API', async () => {
  api.patch.mockResolvedValue({ rule: { ...rule, active: false } });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Switch off' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/instagram-autodm/rules/r1', { active: false }));
});

it('creates a rule with what was typed, and shows the server refusal', async () => {
  api.post.mockRejectedValue(new Error('The link must start with https://'));
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /New rule/ }));
  fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Fitting' } });
  fireEvent.change(screen.getByLabelText(/^Keywords/), { target: { value: 'fitting, install' } });
  fireEvent.change(screen.getByLabelText('Message they get'), { target: { value: 'We fit it for you' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create rule' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/instagram-autodm/rules', {
    name: 'Fitting', keywords: 'fitting, install', matchMode: 'contains', mediaIds: [], message: 'We fit it for you', link: '',
  }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The link must start with https://');
});

it('dmLength counts the message, a blank line and the link, like the server', () => {
  expect(dmLength(' hi ', '')).toBe(2);
  expect(dmLength('hi', 'https://x.co')).toBe(2 + 2 + 12);
});
