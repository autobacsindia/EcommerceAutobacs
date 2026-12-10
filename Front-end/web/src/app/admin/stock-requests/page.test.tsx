/**
 * Admin stock requests: a failed load says so (with a retry) instead of looking like
 * "No pending requests".
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminStockRequestsPage from './page';

const get = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), patch: jest.fn(), post: jest.fn() } }));
jest.mock('react-hot-toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

beforeEach(() => { get.mockReset(); jest.spyOn(console, 'error').mockImplementation(() => {}); });

it('a failed load shows the error and a retry, not the empty state', async () => {
  get.mockRejectedValueOnce(new Error('Not authorized'));
  render(<AdminStockRequestsPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the requests: Not authorized');
  expect(screen.queryByText('No pending requests.')).toBeNull();

  get.mockResolvedValueOnce({ items: [], pagination: { page: 1, pages: 1, total: 0 } });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No pending requests.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
