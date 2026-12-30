/**
 * "Was this helpful?": one tap answers, a No offers a person, a failure never breaks
 * the page, and the questions here are exactly the ones the server accepts.
 */
import fs from 'fs';
import path from 'path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import apiClient from '@/lib/api';
import HelpfulVote from './HelpfulVote';
import { ALL_FAQS } from '@/lib/help/faq';
import { PREORDER_FAQ_GROUP } from '@/lib/help/preOrderFaqs';
import { CHAT_ITEMS, forgetChatAnswer, HELPFUL_COMMENT_MAX } from '@/lib/help/helpful';

expect.extend(toHaveNoViolations);
jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: jest.fn() } }));
const post = apiClient.post as jest.Mock;
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  post.mockReset().mockResolvedValue({ success: true });
  window.localStorage.clear();
  forgetChatAnswer();
});

it('offers exactly the questions the server accepts, with the same comment limit', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../../../../Back-end/server/config/helpfulFeedback.js'), 'utf8');
  const list = (name: string) => [...source.split(`${name} = Object.freeze([`)[1].split(']')[0].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  expect(list('HELPFUL_FAQ_IDS')).toEqual([...ALL_FAQS, ...PREORDER_FAQ_GROUP.faqs].map((f) => f.id).sort());
  expect(list('HELPFUL_CHAT_IDS')).toEqual(Object.keys(CHAT_ITEMS).sort());
  expect(source).toContain(`HELPFUL_COMMENT_MAX = ${HELPFUL_COMMENT_MAX};`);
});

it('sends nothing until a tap; Yes says thanks and sends only the answer and a random id', async () => {
  render(<HelpfulVote item="return-item" />);
  expect(post).not.toHaveBeenCalled();
  tap('Yes');
  expect(await screen.findByText('Thanks for your answer.')).toBeInTheDocument();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const [url, body] = post.mock.calls[0];
  expect(url).toBe('/helpful');
  expect(body).toEqual({ item: 'return-item', helpful: true, voter: expect.stringMatching(/^[0-9a-f]{32}$/) });
  expect(screen.queryByRole('link', { name: /WhatsApp/ })).not.toBeInTheDocument();
});

it('No offers WhatsApp and Contact, and an optional comment', async () => {
  const { container } = render(<HelpfulVote item="return-item" newTab />);
  tap('No');
  expect(await screen.findByRole('link', { name: /WhatsApp us/ })).toHaveAttribute('href', expect.stringContaining('wa.me'));
  expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute('target', '_blank');
  expect(await axe(container)).toHaveNoViolations();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Which address?  ' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send comment' })).toBeEnabled());
  tap('Send comment');
  expect(await screen.findByText('Thanks for your answer.')).toBeInTheDocument();
  expect(post.mock.calls[1][1]).toMatchObject({ helpful: false, comment: 'Which address?' });
  expect(post.mock.calls[1][1].voter).toBe(post.mock.calls[0][1].voter);
});

it('a failed vote brings the buttons back with a short note, and can be tried again', async () => {
  post.mockRejectedValueOnce(new Error('offline'));
  render(<HelpfulVote item="return-item" />);
  tap('Yes');
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
  tap('Yes');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('a failed comment keeps the words', async () => {
  render(<HelpfulVote item="return-item" />);
  tap('No');
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Unclear' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send comment' })).toBeEnabled());
  post.mockRejectedValueOnce(new Error('offline'));
  tap('Send comment');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('textbox')).toHaveValue('Unclear');
});

it('does not ask again in the same browser', async () => {
  const first = render(<HelpfulVote item="return-item" />);
  tap('Yes');
  await waitFor(() => expect(window.localStorage.getItem('helpful:answers')).toContain('return-item'));
  first.unmount();
  render(<HelpfulVote item="return-item" />);
  expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
});

it('a new chat can be rated again, as a new conversation', async () => {
  const first = render(<HelpfulVote item="chat-rexa" />);
  tap('Yes');
  await waitFor(() => expect(window.sessionStorage.getItem('helpful:answers')).toContain('chat-rexa'));
  first.unmount();
  forgetChatAnswer();
  render(<HelpfulVote item="chat-rexa" />);
  tap('Yes');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][1].voter).not.toBe(post.mock.calls[0][1].voter);
});

it('never submits the form it sits in', () => {
  const submit = jest.fn((e) => e.preventDefault());
  render(<form onSubmit={submit}><HelpfulVote item="cancel-after-dispatch" /></form>);
  tap('No');
  expect(submit).not.toHaveBeenCalled();
});

it('works when browser storage is blocked, with one id for the page', async () => {
  const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  render(<><HelpfulVote item="return-item" /><HelpfulVote item="fitment" /></>);
  for (const b of screen.getAllByRole('button', { name: 'Yes' })) fireEvent.click(b);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[0][1].voter).toBe(post.mock.calls[1][1].voter);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  get.mockRestore(); set.mockRestore();
});
