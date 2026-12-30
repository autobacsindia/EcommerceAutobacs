import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import QuestionsScreen from './QuestionsScreen';
import { useAdminQuestions, useAnswerQuestion, useRejectQuestion } from '@/hooks/queries/useProductQuestions';

jest.mock('./HelpfulResults', () => ({ __esModule: true, default: () => <p>helpful results</p> }));
jest.mock('@/hooks/queries/useProductQuestions', () => ({
  useAdminQuestions: jest.fn(),
  useAnswerQuestion: jest.fn(),
  useRejectQuestion: jest.fn(),
}));
jest.mock('@/components/staff/ProductLink', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const question = {
  _id: 'q1',
  product: { _id: 'p1', name: 'Seat cover', slug: 'seat-cover' },
  userName: 'Priya',
  email: 'priya@example.com',
  question: 'Does this fit a 2022 Creta?',
  status: 'pending' as const,
  createdAt: '2026-11-20T10:00:00Z',
};

const mutation = () => ({ mutate: jest.fn(), isPending: false, error: null });
let answer: ReturnType<typeof mutation>;
let reject: ReturnType<typeof mutation>;

function list(over: Record<string, unknown> = {}) {
  return {
    data: { pages: [{ data: [question], nextCursor: null }] },
    isPending: false,
    isSuccess: true,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
    ...over,
  };
}

beforeEach(() => {
  answer = mutation();
  reject = mutation();
  (useAnswerQuestion as jest.Mock).mockReturnValue(answer);
  (useRejectQuestion as jest.Mock).mockReturnValue(reject);
  (useAdminQuestions as jest.Mock).mockReturnValue(list());
});

describe('QuestionsScreen', () => {
  it('lists waiting questions with the asker and product', () => {
    render(<QuestionsScreen />);
    expect(useAdminQuestions).toHaveBeenCalledWith('pending');
    expect(screen.getByText('Does this fit a 2022 Creta?')).toBeInTheDocument();
    expect(screen.getByText('Seat cover')).toBeInTheDocument();
    expect(screen.getByText(/priya@example.com/)).toBeInTheDocument();
  });

  it('publishes the typed answer', () => {
    render(<QuestionsScreen />);
    fireEvent.change(screen.getByLabelText(/Your answer/), { target: { value: '  Yes, it fits.  ' } });
    fireEvent.click(screen.getByRole('button', { name: /Publish answer/ }));
    expect(answer.mutate).toHaveBeenCalledWith({ id: 'q1', answer: 'Yes, it fits.' }, expect.any(Object));
  });

  it('refuses to publish an empty answer', () => {
    render(<QuestionsScreen />);
    fireEvent.click(screen.getByRole('button', { name: /Publish answer/ }));
    expect(answer.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Please type an answer first.');
  });

  it('rejects a question', () => {
    render(<QuestionsScreen />);
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }));
    expect(reject.mutate).toHaveBeenCalledWith('q1');
  });

  it('switches tabs and loads more by cursor', () => {
    const more = list({ hasNextPage: true });
    (useAdminQuestions as jest.Mock).mockReturnValue(more);
    render(<QuestionsScreen />);
    fireEvent.click(screen.getByRole('tab', { name: 'Answered' }));
    expect(useAdminQuestions).toHaveBeenLastCalledWith('answered');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(more.fetchNextPage).toHaveBeenCalled();
  });

  it('says when nothing is waiting', () => {
    (useAdminQuestions as jest.Mock).mockReturnValue(list({ data: { pages: [{ data: [], nextCursor: null }] } }));
    render(<QuestionsScreen />);
    expect(screen.getByText('No questions waiting.')).toBeInTheDocument();
  });

  it('has a "Was this helpful?" tab in place of the question list', () => {
    render(<QuestionsScreen />);
    fireEvent.click(screen.getByRole('tab', { name: 'Was this helpful?' }));
    expect(screen.getByText('helpful results')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});
