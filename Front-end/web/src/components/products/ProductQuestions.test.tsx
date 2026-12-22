/** Product page questions: signed-in only, sent once, and the answered list pages by cursor. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import QuestionForm from './QuestionForm';
import QuestionList from './QuestionList';
import apiClient from '@/lib/api';

let signedIn = true;
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: signedIn }) }));
jest.mock('next/navigation', () => ({ usePathname: () => '/products/seat-cover' }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };

beforeEach(() => { signedIn = true; jest.clearAllMocks(); });

const type = (value: string) => fireEvent.change(screen.getByLabelText(/Ask a question/), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

it('asks a guest to sign in and brings them back to the questions', () => {
  signedIn = false;
  render(<QuestionForm productId="p1" />);
  expect(screen.getByRole('link', { name: 'Sign in to ask a question' }))
    .toHaveAttribute('href', `/login?redirect=${encodeURIComponent('/products/seat-cover#questions')}`);
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('refuses a too-short question without calling the server', () => {
  render(<QuestionForm productId="p1" />);
  type('Fits?');
  send();
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('at least 10');
});

it('sends the question only (no name or email), and keeps the text when sending fails', async () => {
  api.post.mockRejectedValueOnce(new Error('Too many question submissions.')).mockResolvedValueOnce({ success: true });
  render(<QuestionForm productId="p1" />);
  type('  Does this fit a 2022 Creta?  ');
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many');
  expect(screen.getByLabelText(/Ask a question/)).toHaveValue('  Does this fit a 2022 Creta?  ');
  send();
  expect(await screen.findByRole('status')).toHaveTextContent('Question sent');
  expect(api.post).toHaveBeenLastCalledWith('/product-questions', { productId: 'p1', question: 'Does this fit a 2022 Creta?' });
});

it('shows answered questions and loads older ones by cursor', async () => {
  const q = (id: string) => ({ _id: id, question: `Question ${id}?`, answer: 'Yes', userName: 'Asha', createdAt: '2026-12-01T00:00:00Z' });
  api.get.mockResolvedValueOnce({ success: true, data: [q('a')], nextCursor: 'c1' })
    .mockResolvedValueOnce({ success: true, data: [q('b')], nextCursor: null });
  render(<QuestionList productId="p1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Show more questions' }));
  expect(await screen.findByText('Question b?')).toBeInTheDocument();
  expect(screen.getByText('Question a?')).toBeInTheDocument();
  expect(api.get).toHaveBeenLastCalledWith('/product-questions/product/p1?cursor=c1');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Show more questions' })).not.toBeInTheDocument());
});
