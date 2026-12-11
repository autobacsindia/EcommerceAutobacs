/**
 * Polls, on screen and in the cache.
 *
 * The server owns the tally (PUT /chat/messages/:id/vote sends my whole choice,
 * so a retried tap lands in the same state). The card draws what it is given,
 * offers voting only on a live message, and the optimistic update follows the
 * same rule as the server.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MessageItem from './MessageItem';
import { PollDialog } from './Poll';
import { nextVotes, withVote } from '@/hooks/queries/useTeamChat';
import type { ChatMessage, ChatPerson, ChatPoll } from '@/hooks/queries/useTeamChat';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const me: ChatPerson = { id: 'me', name: 'Sam', role: 'staff', team: 'sales', teamLabel: 'GTM', isHead: false };
const anu: ChatPerson = { id: 'anu', name: 'Anu', role: 'staff', team: 'accounts', teamLabel: 'Accounts', isHead: true };
const ravi: ChatPerson = { id: 'ravi', name: 'Ravi', role: 'staff', team: 'operations', teamLabel: 'Operations', isHead: false };
const people = new Map([me, anu, ravi].map((p) => [p.id, p]));

const poll = (over: Partial<ChatPoll> = {}): ChatPoll => ({
  question: 'Which seat cover?',
  multiple: false,
  voterCount: 2,
  options: [
    { id: 'o1', text: 'A', count: 1, userIds: ['anu'] },
    { id: 'o2', text: 'B', count: 1, userIds: ['me'] },
    { id: 'o3', text: 'C', count: 0, userIds: [] },
  ],
  ...over,
});

const base = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1', channelId: 'c', seq: 3, kind: 'user', text: 'Which seat cover?', deleted: false,
  sender: anu, clientId: null, attachments: [], mentions: [], mentionTeams: [], refs: [],
  createdAt: new Date().toISOString(), editableUntil: null, reactions: [], poll: poll(), ...over,
});

const draw = (m: ChatMessage, onVote: jest.Mock | undefined = jest.fn()) => {
  render(
    <MessageItem
      message={m} meId="me" meName="Sam" peopleById={people} orderHref={(id) => `/o/${id}`} onRetry={() => {}}
      onVote={onVote}
    />,
  );
  return onVote;
};

describe('poll card', () => {
  it('shows the question, each answer with its count, and ticks mine', () => {
    draw(base());
    const card = screen.getByTestId('chat-poll');
    expect(within(card).getByText('Which seat cover?')).toBeInTheDocument();
    expect(within(card).getByText('Select one')).toBeInTheDocument();
    const radios = within(card).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    expect(radios[0]).toHaveAttribute('aria-checked', 'false');
    expect(within(card).getByText('2 people voted')).toBeInTheDocument();
  });

  it('a tap moves my single vote; tapping my answer takes it back', () => {
    const onVote = draw(base());
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[2]);
    expect(onVote).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'm1' }), ['o3']);
    fireEvent.click(radios[1]);
    expect(onVote).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'm1' }), []);
  });

  it('a multi-answer poll adds to my choice', () => {
    const onVote = draw(base({ poll: poll({ multiple: true }) }));
    expect(screen.getByText('Select one or more')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(onVote).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'm1' }), ['o2', 'o1']);
  });

  it('"View votes" names who chose what', () => {
    draw(base());
    fireEvent.click(screen.getByRole('button', { name: 'View votes' }));
    const dialog = screen.getByRole('dialog', { name: 'Poll details' });
    expect(within(dialog).getByText('Anu')).toBeInTheDocument();
    expect(within(dialog).getByText('You')).toBeInTheDocument();
    expect(within(dialog).getByText('No votes')).toBeInTheDocument();
  });

  it('a pending poll cannot be voted on, and a poll offers no Edit', () => {
    const onVote = draw(base({ pending: true, sender: me, editableUntil: new Date(Date.now() + 600_000).toISOString() }));
    fireEvent.click(screen.getAllByRole('radio')[0]);
    expect(onVote).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it('a deleted poll shows no answers', () => {
    draw(base({ deleted: true, poll: null, text: '' }));
    expect(screen.queryByTestId('chat-poll')).not.toBeInTheDocument();
  });
});

describe('the optimistic tally follows the server rule', () => {
  it('withVote replaces my whole choice and recounts voters', () => {
    const p = withVote(poll(), 'me', ['o1']);
    expect(p.options.map((o) => o.count)).toEqual([2, 0, 0]);
    expect(p.voterCount).toBe(2);
    expect(withVote(p, 'me', []).voterCount).toBe(1);
    // Same choice twice = same state.
    expect(withVote(withVote(poll(), 'me', ['o3']), 'me', ['o3'])).toEqual(withVote(poll(), 'me', ['o3']));
  });

  it('nextVotes: single moves, multi toggles', () => {
    expect(nextVotes(poll(), 'me', 'o1')).toEqual(['o1']);
    expect(nextVotes(poll(), 'me', 'o2')).toEqual([]);
    expect(nextVotes(poll({ multiple: true }), 'me', 'o3')).toEqual(['o2', 'o3']);
  });
});

describe('create poll dialog', () => {
  it('needs a question and two different options, then sends them', async () => {
    const onCreate = jest.fn().mockResolvedValue({});
    const onClose = jest.fn();
    render(<PollDialog onCreate={onCreate} onClose={onClose} />);
    const send = screen.getByRole('button', { name: 'Send poll' });
    expect(send).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Ask a question'), { target: { value: 'Which one?' } });
    fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: 'A' } });
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'a' } });
    expect(screen.getByText('Each option must be different.')).toBeInTheDocument();
    expect(send).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'B' } });
    // Typing in the last box opens another.
    fireEvent.change(screen.getByLabelText('Option 3'), { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(send);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      question: 'Which one?', options: ['A', 'B', 'C'], multiple: true, clientId: expect.any(String),
    }));
  });

  it('"Add option" is always there, so a third answer is easy to find', () => {
    render(<PollDialog onCreate={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByText('2/12 options')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    expect(screen.getByLabelText('Option 3')).toBeInTheDocument();
    expect(screen.getByText('3/12 options')).toBeInTheDocument();
  });

  it('shows the server’s reason when sending fails, and keeps the form', async () => {
    const onCreate = jest.fn().mockRejectedValue(new Error('A poll can have up to 12 options'));
    const onClose = jest.fn();
    render(<PollDialog onCreate={onCreate} onClose={onClose} />);
    fireEvent.change(screen.getByPlaceholderText('Ask a question'), { target: { value: 'Q' } });
    fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send poll' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A poll can have up to 12 options');
    expect(onClose).not.toHaveBeenCalled();
  });
});
