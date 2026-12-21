/**
 * A chat photo opens on the same page, and the chat's other photos are one
 * arrow away — before, each photo was only a link to itself in a new tab.
 */
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { ChatPhotos, chatPhotosOf } from './ChatPhotoViewer';
import MessageItem from './MessageItem';
import type { ChatMessage, ChatPerson } from '@/hooks/queries/useTeamChat';

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const priya: ChatPerson = { id: 'u2', name: 'Priya', role: 'staff', team: 'procurement', teamLabel: 'Procurement', isHead: true };
const photo = (n: number) => ({ url: `/api/chat/files/p${n}`, kind: 'image' as const, name: `shot ${n}.png`, mime: 'image/png', size: 2048 });
const pdf = { url: '/api/chat/files/doc', kind: 'file' as const, name: 'bill.pdf', mime: 'application/pdf', size: 10 };
const msg = (id: string, attachments: ChatMessage['attachments'], over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, channelId: 'c1', seq: 1, kind: 'user', text: '', deleted: false, sender: priya, clientId: null,
  attachments, mentions: [], mentionTeams: [], refs: [], createdAt: '2026-12-21T09:31:00Z', ...over,
} as ChatMessage);

const list = (messages: ChatMessage[]) => (
  <ChatPhotos messages={messages}>
    {messages.map((m) => (
      <MessageItem key={m.id} message={m} meId="me" meName="Sana" peopleById={new Map()} orderHref={(id) => `/o/${id}`} onRetry={() => {}} />
    ))}
  </ChatPhotos>
);
const chat = [msg('m1', [photo(1)]), msg('m2', [pdf, photo(2), photo(3)]), msg('m3', [photo(4)])];
const tile = (n: number) => screen.getAllByTestId('chat-photo')[n];
const key = (k: string) => fireEvent.keyDown(screen.getByRole('button', { name: 'Close photo' }), { key: k });
const viewer = () => screen.queryByRole('dialog', { name: 'Photo viewer' });

it('collects the photos of a chat in order, without files or deleted messages', () => {
  const all = chatPhotosOf([...chat, msg('m4', [photo(5)], { deleted: true })]);
  expect(all.map((p) => p.name)).toEqual(['shot 1.png', 'shot 2.png', 'shot 3.png', 'shot 4.png']);
});

it('opens the clicked photo and moves through the whole chat, stopping at both ends', () => {
  render(list(chat));
  expect(viewer()).toBeNull();
  fireEvent.click(tile(1)); // the first photo of the second message
  expect(viewer()).toBeInTheDocument();
  expect(screen.getByText('2 of 4')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
  expect(screen.getByText('3 of 4')).toBeInTheDocument();
  key('ArrowRight');
  expect(screen.getByText('4 of 4')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
  key('ArrowRight');
  expect(screen.getByText('4 of 4')).toBeInTheDocument();

  for (let i = 0; i < 5; i += 1) key('ArrowLeft');
  expect(screen.getByText('1 of 4')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Previous photo' })).toBeNull();
});

it('Escape closes the photo only, not the thread behind it', () => {
  const thread = jest.fn();
  document.addEventListener('keydown', thread);
  render(list(chat));
  fireEvent.click(tile(0));
  key('Escape');
  expect(viewer()).toBeNull();
  expect(thread).not.toHaveBeenCalled();
  document.removeEventListener('keydown', thread);
});

it('keeps showing the same photo when a new message arrives', () => {
  const { rerender } = render(list(chat));
  fireEvent.click(tile(3));
  rerender(list([msg('m0', [photo(9)]), ...chat]));
  expect(screen.getByText('4 of 4')).toBeInTheDocument();
  expect(viewer()).toHaveTextContent('shot 4.png');
  key('Escape');
  fireEvent.click(tile(0)); // reopened: the new photo is in the list
  expect(screen.getByText('1 of 5')).toBeInTheDocument();
});

it('downloads the photo being shown, and loads only it and its neighbours', () => {
  render(list(chat));
  fireEvent.click(tile(0));
  expect(screen.getByRole('link', { name: 'Download photo' })).toHaveAttribute('href', '/api/chat/files/p1?download=1');
  expect(viewer()!.querySelectorAll('img')).toHaveLength(2);
});

it('says so when a photo cannot be loaded', () => {
  render(list(chat));
  fireEvent.click(tile(0));
  fireEvent.error(viewer()!.querySelector('img')!);
  expect(viewer()).toHaveTextContent('could not be loaded');
});

it('one photo alone shows no arrows or counter', () => {
  render(list([chat[0]]));
  fireEvent.click(tile(0));
  expect(screen.queryByText('1 of 1')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
});

it('ctrl/cmd-click is left to the browser (a new tab)', () => {
  render(list(chat));
  for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
    const e = createEvent.click(tile(0), mod);
    act(() => { tile(0).dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
  }
  expect(viewer()).toBeNull();
});

it('a late "closed" report from the last photo does not close the next one', () => {
  render(list(chat));
  fireEvent.click(tile(0));
  key('Escape');
  fireEvent.click(tile(1));
  fireEvent(viewer()!, new Event('close'));
  expect(screen.getByText('2 of 4')).toBeInTheDocument();
});
