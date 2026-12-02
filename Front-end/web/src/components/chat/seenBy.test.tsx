/**
 * "Seen by" on screen: the line under my newest message, the full list, and
 * the ⋮ menu entry — offered only on my own top-level messages.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ChatMessage, ChatPerson, SeenBy } from '@/hooks/queries/useTeamChat';

let seenData: SeenBy | undefined;
let seenState = { isLoading: false, isError: false };
const refetch = jest.fn();
jest.mock('@/hooks/queries/useTeamChat', () => ({
  ...jest.requireActual('@/hooks/queries/useTeamChat'),
  useSeenBy: () => ({ data: seenData, refetch, ...seenState }),
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { SeenByDialog, SeenLine } from './SeenBy';
import MessageItem from './MessageItem';

const person = (id: string, name: string): ChatPerson => ({ id, name, role: 'staff', team: 'sales', teamLabel: 'Sales', isHead: false });
const me = person('me', 'Sam');
const ravi = person('ravi', 'Ravi');
const anu = person('anu', 'Anu');
const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1', channelId: 'c', seq: 3, kind: 'user', text: 'Stock check please', deleted: false,
  sender: me, clientId: null, attachments: [], mentions: [], mentionTeams: [], refs: [],
  createdAt: '2026-12-01T05:00:00Z', ...over,
});

beforeEach(() => { seenData = undefined; seenState = { isLoading: false, isError: false }; refetch.mockReset(); });

describe('the line under my newest message', () => {
  const line = (oneToOne: boolean, onOpen = jest.fn()) => {
    render(<SeenLine channelId="c" message={msg()} oneToOne={oneToOne} onOpen={onOpen} />);
    return onOpen;
  };

  it('one-to-one: "Sent" until they read it, then "Seen"', () => {
    seenData = { seen: [], notSeen: [ravi] };
    const { unmount } = render(<SeenLine channelId="c" message={msg()} oneToOne onOpen={() => {}} />);
    expect(screen.getByRole('button', { name: /^Sent\./ })).toBeInTheDocument();
    unmount();
    seenData = { seen: [ravi], notSeen: [] };
    line(true);
    expect(screen.getByRole('button', { name: /^Seen\./ })).toBeInTheDocument();
  });

  it('group: "Seen by 1 of 2", "Seen by everyone", "Not seen yet"; a click opens the list', () => {
    seenData = { seen: [ravi], notSeen: [anu] };
    const onOpen = line(false);
    fireEvent.click(screen.getByRole('button', { name: /Seen by 1 of 2/ }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('group: everyone / nobody', () => {
    seenData = { seen: [ravi, anu], notSeen: [] };
    const { unmount } = render(<SeenLine channelId="c" message={msg()} oneToOne={false} onOpen={() => {}} />);
    expect(screen.getByText('Seen by everyone')).toBeInTheDocument();
    unmount();
    seenData = { seen: [], notSeen: [ravi, anu] };
    line(false);
    expect(screen.getByText('Not seen yet')).toBeInTheDocument();
  });

  it('shows nothing until the answer arrives (no flicker of a wrong label)', () => {
    const { container } = render(<SeenLine channelId="c" message={msg()} oneToOne onOpen={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the full list', () => {
  it('names who has seen it and who has not', () => {
    seenData = { seen: [ravi], notSeen: [anu] };
    render(<SeenByDialog channelId="c" message={msg()} onClose={() => {}} />);
    expect(screen.getByRole('region', { name: 'Seen' })).toHaveTextContent('Ravi');
    expect(screen.getByRole('region', { name: 'Not seen yet' })).toHaveTextContent('Anu');
  });

  it('a failed load says so and can be retried', () => {
    seenState = { isLoading: false, isError: true };
    render(<SeenByDialog channelId="c" message={msg()} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('the ⋮ menu', () => {
  const item = (m: ChatMessage, onSeenBy = jest.fn()) => {
    render(
      <MessageItem message={m} meId="me" meName="Sam" peopleById={new Map([[me.id, me], [ravi.id, ravi]])}
        orderHref={(id) => `/o/${id}`} onRetry={() => {}} onSeenBy={onSeenBy} />,
    );
    // The ⋮ button appears only when the message has actions to offer.
    const more = screen.queryByRole('button', { name: 'More actions' });
    if (more) fireEvent.click(more);
    return onSeenBy;
  };

  it('offers "Seen by" on my own message', () => {
    const onSeenBy = item(msg());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Seen by' }));
    expect(onSeenBy).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
  });

  it('not on someone else\'s message', () => {
    item(msg({ sender: ravi }));
    expect(screen.queryByRole('menuitem', { name: 'Seen by' })).toBeNull();
  });

  it('not on a thread reply', () => {
    item(msg({ threadRoot: 'root1' }));
    expect(screen.queryByRole('menuitem', { name: 'Seen by' })).toBeNull();
  });
});
