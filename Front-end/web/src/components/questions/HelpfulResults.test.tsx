import { fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import HelpfulResults from './HelpfulResults';
import { useHelpfulComments, useHelpfulSummary } from '@/hooks/queries/useHelpfulFeedback';

expect.extend(toHaveNoViolations);
jest.mock('@/hooks/queries/useHelpfulFeedback', () => ({ useHelpfulComments: jest.fn(), useHelpfulSummary: jest.fn() }));

const ok = { isSuccess: true, isPending: false, isError: false };
const fetchNextPage = jest.fn();
const setUp = (summary: object, comments: object) => {
  (useHelpfulSummary as jest.Mock).mockReturnValue({ ...ok, ...summary });
  (useHelpfulComments as jest.Mock).mockReturnValue({ ...ok, fetchNextPage, ...comments });
  return render(<HelpfulResults />);
};

it('shows totals by question, and comments as plain text', async () => {
  const { container } = setUp(
    { data: [{ item: 'return-item', yes: 2, no: 5 }, { item: 'chat-rexa', yes: 1, no: 0 }] },
    { hasNextPage: true, data: { pages: [{ data: [{ _id: '1', item: 'return-item', helpful: false, comment: '<img src=x onerror=alert(1)>', createdAt: '2026-12-30T10:00:00Z' }] }] } },
  );
  expect(screen.getByText('5 No')).toBeInTheDocument();
  expect(screen.getByText('Chat with Rexa')).toBeInTheDocument();
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  expect(container.querySelector('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(fetchNextPage).toHaveBeenCalledTimes(1);
  expect(await axe(container)).toHaveNoViolations();
});

it('says so when there is nothing yet, or when it cannot load', () => {
  setUp({ data: [] }, { data: { pages: [{ data: [] }] } }).unmount();
  setUp({ isSuccess: false, isError: true }, { isSuccess: false, isError: true });
  expect(screen.getAllByRole('alert')).toHaveLength(2);
});
