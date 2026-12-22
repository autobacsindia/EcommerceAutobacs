/**
 * Two message actions the owner asked for (Dec 2026):
 *  - "Copy" in a message's ⋮ menu (and on right-click): the words as plain
 *    text, formatting removed, line breaks kept; hidden when there are no words.
 *  - A colleague's photo or name opens your one-to-one chat with them — not on
 *    your own messages, and a short note for someone who has left.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ChatAttachment, ChatMessage, ChatPerson } from '@/hooks/queries/useTeamChat';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

import MessageItem from './MessageItem';
import { plainText } from './chatFormat';

const anu: ChatPerson = { id: 'anu', name: 'Anu', role: 'staff', team: 'accounts', teamLabel: 'Accounts', isHead: true };
const me: ChatPerson = { id: 'me', name: 'Sam', role: 'staff', team: null, teamLabel: null, isHead: false };
const photo: ChatAttachment = { url: 'https://cdn.example/p.jpg', name: 'p.jpg', size: 1000, kind: 'image' } as ChatAttachment;
const base = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1', channelId: 'c', seq: 3, kind: 'user', text: 'Supplier quote', deleted: false,
  sender: anu, clientId: null, attachments: [], mentions: [], mentionTeams: [], refs: [],
  createdAt: new Date().toISOString(), editableUntil: null, reactions: [], ...over,
});
const people = new Map([[anu.id, anu], [me.id, me]]);
const draw = (m: ChatMessage, extra: Partial<React.ComponentProps<typeof MessageItem>> = {}) =>
  render(<MessageItem message={m} meId="me" meName="Sam" peopleById={people} orderHref={(id) => `/o/${id}`} onRetry={() => {}} {...extra} />);

const writeText = jest.fn().mockResolvedValue(undefined);
beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

const copyFromMenu = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' })); });
};

describe('plainText', () => {
  it('removes markers and keeps line breaks, lists and link addresses', () => {
    expect(plainText('*Urgent* ship _today_\n- one\n- __two__\n1. ~three~\n> quoted\n{c:red}red{/c} {h:yellow}hi{/h} `code`'))
      .toBe('Urgent ship today\n- one\n- two\n1. three\nquoted\nred hi code');
    expect(plainText('See [the sheet](https://x.example/s) or https://y.example')).toBe('See the sheet (https://x.example/s) or https://y.example');
    expect(plainText('```\nnpm ci\n```')).toBe('npm ci');
    expect(plainText('   ')).toBe('');
  });
});

describe('Copy', () => {
  it('copies a text message and says "Copied"', async () => {
    draw(base({ text: 'Supplier quote' }));
    await copyFromMenu();
    expect(writeText).toHaveBeenCalledWith('Supplier quote');
    expect(screen.getByRole('status')).toHaveTextContent('Copied');
  });

  it('copies a formatted message as plain text', async () => {
    draw(base({ text: '*Total* is _₹4,500_\n- pads\n- oil' }));
    await copyFromMenu();
    expect(writeText).toHaveBeenCalledWith('Total is ₹4,500\n- pads\n- oil');
  });

  it('is not offered on a photo with no caption', () => {
    draw(base({ text: '', attachments: [photo] }), { onStar: jest.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Copy' })).not.toBeInTheDocument();
  });

  it('copies the caption of a photo', async () => {
    draw(base({ text: 'Front bumper damage', attachments: [photo] }));
    await copyFromMenu();
    expect(writeText).toHaveBeenCalledWith('Front bumper damage');
  });

  it('right-click on the message opens the same menu', () => {
    draw(base());
    const prevented = !fireEvent.contextMenu(screen.getByText('Supplier quote'));
    expect(prevented).toBe(true);
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeInTheDocument();
  });

  it('right-click on a photo keeps the browser menu', () => {
    draw(base({ text: '', attachments: [photo] }));
    const prevented = !fireEvent.contextMenu(screen.getByAltText('p.jpg'));
    expect(prevented).toBe(false);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    document.execCommand = jest.fn().mockReturnValue(false);
    draw(base());
    await copyFromMenu();
    expect(screen.getByRole('status')).toHaveTextContent('Could not copy');
  });
});

describe('photo opens a direct chat', () => {
  it('a colleague’s photo and name open my chat with them', () => {
    const onOpenPerson = jest.fn();
    draw(base(), { onOpenPerson });
    fireEvent.click(screen.getByTestId('sender-photo'));
    fireEvent.click(screen.getByRole('button', { name: 'Anu' }));
    expect(onOpenPerson).toHaveBeenNthCalledWith(1, 'anu');
    expect(onOpenPerson).toHaveBeenNthCalledWith(2, 'anu');
  });

  it('my own message has no clickable photo', () => {
    draw(base({ sender: me }), { onOpenPerson: jest.fn() });
    expect(screen.queryByTestId('sender-photo')).not.toBeInTheDocument();
  });

  it('automatic updates are not clickable', () => {
    draw(base({ kind: 'system', sender: null }), { onOpenPerson: jest.fn() });
    expect(screen.queryByTestId('sender-photo')).not.toBeInTheDocument();
  });

  it('someone who has left gets a short note, not a chat', () => {
    const onOpenPerson = jest.fn();
    const gone: ChatPerson = { ...anu, id: 'gone', name: 'Ravi' };
    draw(base({ sender: gone }), { onOpenPerson });
    fireEvent.click(screen.getByTestId('sender-photo'));
    expect(onOpenPerson).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Ravi has left');
  });
});
