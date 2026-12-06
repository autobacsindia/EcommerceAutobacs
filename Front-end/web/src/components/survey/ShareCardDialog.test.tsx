import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ShareCardDialog from './ShareCardDialog';
import { cardFileName } from './cardImage';

const post = jest.fn();
const upload = jest.fn();
const openDm = jest.fn();

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/lib/directUpload', () => ({ uploadDirect: (...a: unknown[]) => upload(...a) }));
jest.mock('@/hooks/queries/useTeamChat', () => ({
  useChatPeople: () => ({
    isLoading: false,
    data: [
      { id: 'u1', name: 'Anu', role: 'staff', team: null, teamLabel: 'Sales', isHead: false },
      { id: 'u2', name: 'Herald K', role: 'staff', team: null, teamLabel: 'Operations', isHead: false },
    ],
  }),
  useOpenDm: () => ({ mutateAsync: (id: string) => openDm(id) }),
}));

beforeEach(() => {
  post.mockReset().mockResolvedValue({});
  upload.mockReset().mockResolvedValue(['key-1']);
  openDm.mockReset().mockResolvedValue({ channel: { id: 'dm-9' } });
});

const png = () => Promise.resolve(new File(['x'], 'herald-year-end-2026.png', { type: 'image/png' }));

it('lists the person the card is about first', () => {
  render(<ShareCardDialog cardName="Herald" makeImage={png} onClose={() => {}} />);
  const names = screen.getAllByRole('button').map((b) => b.textContent ?? '').filter((t) => /Anu|Herald K/.test(t));
  expect(names[0]).toMatch(/Herald K/);
});

it('opens a chat with the picked person and sends the card as a picture, once', async () => {
  render(<ShareCardDialog cardName="Herald" makeImage={png} onClose={() => {}} />);
  const btn = screen.getByRole('button', { name: /Herald K/ });
  fireEvent.click(btn);
  fireEvent.click(btn); // a double tap must not send twice
  await screen.findByText(/Sent to Herald K in chat/);
  expect(openDm).toHaveBeenCalledTimes(1);
  expect(openDm).toHaveBeenCalledWith('u2');
  expect(upload).toHaveBeenCalledWith('/chat/channels/dm-9/uploads', [expect.any(File)]);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/chat/channels/dm-9/messages', expect.objectContaining({ uploads: ['key-1'], clientId: expect.any(String) }));
  expect(screen.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', '/admin/chat?c=dm-9');
});

it('shows the error and lets you try again when sending fails', async () => {
  post.mockRejectedValueOnce(new Error('Network down'));
  render(<ShareCardDialog cardName="Herald" makeImage={png} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /Herald K/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  fireEvent.click(screen.getByRole('button', { name: /Herald K/ }));
  await waitFor(() => expect(screen.getByText(/Sent to Herald K/)).toBeInTheDocument());
});

it('names the file after the person', () => {
  expect(cardFileName('Herald')).toBe('herald-year-end-2026');
  expect(cardFileName('  ')).toBe('card-year-end-2026');
});
