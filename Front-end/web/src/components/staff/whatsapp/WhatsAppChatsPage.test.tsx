/**
 * The two-pane chat screen: the list and the open chat side by side; on a phone one
 * at a time with a back button; a full-screen mode that Esc leaves.
 */
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import WhatsAppChatsPage from './WhatsAppChatsPage';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
let authUser: { role: string; staff?: { team: string; isHead: boolean } } = { role: 'staff', staff: { team: 'sales', isHead: false } };
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: authUser }) }));
jest.mock('next/navigation', () => ({ usePathname: () => '/team/whatsapp-chats', useSearchParams: () => new URLSearchParams() }));

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
const row = { phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-15T06:00:00Z', owner: null, preview: { dir: 'in', state: 'pending', text: 'Thar mats?', type: 'text' } };
const chat = {
  ...row, lead: null, canMove: false, firstReply: null, customerLanguage: null,
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  messages: [{ id: '65a000000000000000000001', dir: 'in', by: 'customer', text: 'Thar mats?', type: 'text', state: 'pending', note: null, tools: [], at: '2026-12-15T06:00:00Z' }],
};

beforeEach(() => {
  authUser = { role: 'staff', staff: { team: 'sales', isHead: false } };
  post.mockReset();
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


describe('Hide chat', () => {
  const withChat = (over: Record<string, unknown>) => get.mockImplementation((path: string) => {
    if (path.endsWith('/summary')) return Promise.resolve({ mode: 'live', style: 'salesman', assistantName: 'Rexa', needsHuman: 0, humanActiveMinutes: 30 });
    if (path.startsWith('/staff/whatsapp-chats?')) return Promise.resolve({ chats: [row], nextCursor: null });
    if (path.includes('/staff/whatsapp-chats/%2B919876543210')) return Promise.resolve({ chat: { ...chat, ...over } });
    return Promise.resolve({});
  });

  it('a member sees no Hide button and no Hidden tab', async () => {
    withChat({ canHide: false });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
    await screen.findByRole('region', { name: 'Chat with Ravi' });
    expect(screen.queryByRole('button', { name: /Hide chat/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Hidden' })).not.toBeInTheDocument();
  });

  it('the head confirms first, then the chat is hidden; Cancel does nothing', async () => {
    authUser = { role: 'staff', staff: { team: 'sales', isHead: true } };
    withChat({ canHide: true, hidden: null });
    post.mockResolvedValue({ chat: { ...chat, canHide: true, hidden: { at: '2026-12-17T08:00:00Z', byName: 'Head' } } });
    renderPage();
    expect(await screen.findByRole('tab', { name: 'Hidden' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Hide chat/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Hide chat/ }));
    const ask = screen.getByRole('alertdialog', { name: 'Hide this chat?' });
    expect(ask).toHaveTextContent(/comes back by itself when the customer writes again/);
    fireEvent.click(within(ask).getByRole('button', { name: 'Hide' }));
    expect(await screen.findByText(/Hidden from the list by Head/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/staff/whatsapp-chats/%2B919876543210/hide', {});
  });

  it('a hidden chat can be shown again', async () => {
    authUser = { role: 'admin' };
    withChat({ canHide: true, hidden: { at: '2026-12-17T08:00:00Z', byName: 'Head' } });
    post.mockResolvedValue({ chat: { ...chat, canHide: true, hidden: null } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show in the list again' }));
    expect(await screen.findByRole('button', { name: /Hide chat/ })).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/staff/whatsapp-chats/%2B919876543210/unhide', {});
  });
});

describe('search and the "Waiting for a reply" tab (owner 2026-12-17)', () => {
  it('typing in the search box asks the server for matching chats; clearing it lists all again', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Ravi/ });
    fireEvent.change(screen.getByLabelText('Search chats by customer name or phone number'), { target: { value: ' 98765 ' } });
    await screen.findByRole('button', { name: 'Clear search' });
    await new Promise((r) => { setTimeout(r, 400); });
    expect(get.mock.calls.some(([p]) => String(p).startsWith('/staff/whatsapp-chats?') && String(p).includes('q=98765'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByLabelText('Search chats by customer name or phone number')).toHaveValue('');
  });

  it('a waiting chat shows "Waiting for a reply"; the tab counts them', async () => {
    get.mockImplementation((path: string) => {
      if (path.endsWith('/summary')) return Promise.resolve({ mode: 'off', style: 'salesman', assistantName: 'Rexa', needsHuman: 3, humanActiveMinutes: 30 });
      if (path.startsWith('/staff/whatsapp-chats?')) return Promise.resolve({ chats: [{ ...row, needsHuman: true, lastInboundAt: '2026-12-15T06:00:00Z' }], nextCursor: null });
      return Promise.resolve({});
    });
    renderPage();
    expect(await screen.findByText('Waiting for a reply')).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Waiting for a reply (3)' })).toBeInTheDocument();
  });

  it('an AI hand-over newer than the last customer message still says why', async () => {
    get.mockImplementation((path: string) => {
      if (path.endsWith('/summary')) return Promise.resolve({ mode: 'live', style: 'salesman', assistantName: 'Rexa', needsHuman: 1, humanActiveMinutes: 30 });
      if (path.startsWith('/staff/whatsapp-chats?')) {
        return Promise.resolve({ chats: [{ ...row, needsHuman: true, lastInboundAt: '2026-12-15T06:00:00Z', handoff: { reason: 'refund', label: 'Refund', summary: '', at: '2026-12-15T06:01:00Z', leadId: null } }], nextCursor: null });
      }
      return Promise.resolve({});
    });
    renderPage();
    expect(await screen.findByText('Needs a person: Refund')).toBeInTheDocument();
  });
});

describe('AI off (owner 2026-12-17)', () => {
  it('no pause button and no AI notes while the AI is off', async () => {
    get.mockImplementation((path: string) => {
      if (path.endsWith('/summary')) return Promise.resolve({ mode: 'off', style: 'salesman', assistantName: 'Rexa', needsHuman: 0, humanActiveMinutes: 30 });
      if (path.startsWith('/staff/whatsapp-chats?')) return Promise.resolve({ chats: [row], nextCursor: null });
      if (path.includes('/staff/whatsapp-chats/%2B919876543210')) return Promise.resolve({ chat: { ...chat, paused: true } });
      return Promise.resolve({});
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ravi/ }));
    await screen.findByRole('region', { name: 'Chat with Ravi' });
    expect(screen.queryByRole('button', { name: /I'll handle this|Give back/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/is paused on this chat/)).not.toBeInTheDocument();
    expect(screen.getByText(/The AI is off: the team answers every chat/)).toBeInTheDocument();
  });
});
