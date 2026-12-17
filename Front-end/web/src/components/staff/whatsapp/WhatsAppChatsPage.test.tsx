/**
 * The two-pane chat screen: the list and the open chat side by side; on a phone one
 * at a time with a back button; a full-screen mode that Esc leaves.
 */
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import WhatsAppChatsPage from './WhatsAppChatsPage';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('next/navigation', () => ({ usePathname: () => '/team/whatsapp-chats', useSearchParams: () => new URLSearchParams() }));

const get = apiClient.get as jest.Mock;
const row = { phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-15T06:00:00Z', owner: null, preview: { dir: 'in', state: 'pending', text: 'Thar mats?', type: 'text' } };
const chat = {
  ...row, lead: null, canMove: false, firstReply: null, customerLanguage: null,
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  messages: [{ id: '65a000000000000000000001', dir: 'in', by: 'customer', text: 'Thar mats?', type: 'text', state: 'pending', note: null, tools: [], at: '2026-12-15T06:00:00Z' }],
};

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path.endsWith('/summary')) return Promise.resolve({ mode: 'live', style: 'salesman', assistantName: 'Rexa', needsHuman: 0, humanActiveMinutes: 30 });
    if (path.startsWith('/staff/whatsapp-chats?')) return Promise.resolve({ chats: [row], nextCursor: null });
    if (path.includes('/staff/whatsapp-chats/%2B919876543210')) return Promise.resolve({ chat });
    return Promise.resolve({});
  });
});

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WhatsAppChatsPage />
  </QueryClientProvider>,
);

it('opens a chat beside the list, and the back button returns to the list', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
  const section = await screen.findByRole('region', { name: 'Chat with Ravi' });
  expect(within(section).getByText('Thar mats?')).toBeInTheDocument();
  expect(screen.getByLabelText('Your reply')).toBeInTheDocument(); // staff can answer from here

  fireEvent.click(within(section).getByRole('button', { name: 'Back to the chat list' }));
  expect(screen.queryByRole('region', { name: 'Chat with Ravi' })).not.toBeInTheDocument();
  expect(screen.getByText('Pick a chat to read it.')).toBeInTheDocument();
});

it('full screen covers the window, keeps the filters, and Esc leaves it', async () => {
  renderPage();
  await screen.findByRole('button', { name: /Ravi/ });
  fireEvent.click(screen.getByRole('button', { name: /Full screen/ }));
  const dialog = screen.getByRole('dialog', { name: 'WhatsApp chats, full screen' });
  expect(dialog.className).toMatch(/fixed inset-0/);
  expect(within(dialog).getByRole('tab', { name: 'My chats' })).toBeInTheDocument();
  expect(document.body.style.overflow).toBe('hidden');

  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(document.body.style.overflow).toBe('');
});

it("hides the pause button from someone who may not reply on this chat (the server refuses them too)", async () => {
  get.mockImplementation((path: string) => {
    if (path.endsWith('/summary')) return Promise.resolve({ mode: 'live', style: 'salesman', assistantName: 'Rexa', needsHuman: 0, humanActiveMinutes: 30 });
    if (path.startsWith('/staff/whatsapp-chats?')) return Promise.resolve({ chats: [row], nextCursor: null });
    if (path.includes('/staff/whatsapp-chats/%2B919876543210')) {
      return Promise.resolve({ chat: { ...chat, reply: { ...chat.reply, allowed: false } } });
    }
    return Promise.resolve({});
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
  await screen.findByRole('region', { name: 'Chat with Ravi' });
  expect(screen.queryByRole('button', { name: /I'll handle this/ })).not.toBeInTheDocument();
});

it('shows the pause button to someone who may reply', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
  expect(await screen.findByRole('button', { name: /I'll handle this/ })).toBeInTheDocument();
});

