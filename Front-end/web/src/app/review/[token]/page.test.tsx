import { fireEvent, render, screen } from '@testing-library/react';
import apiClient from '@/lib/api';
import ReviewByLinkPage from './page';

jest.mock('next/navigation', () => ({ useParams: () => ({ token: 't' }) }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

it('a failed send keeps the typed review and can be sent again', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ success: true, suggestedName: 'Test', product: { name: 'Lamp', slug: 'lamp', image: '' } });
  const post = (apiClient.post as jest.Mock).mockRejectedValueOnce(new Error('Network problem')).mockResolvedValueOnce({ success: true });
  render(<ReviewByLinkPage />);

  fireEvent.click(await screen.findByLabelText('5 stars'));
  fireEvent.change(screen.getByLabelText('Your review'), { target: { value: 'Bright and easy to fit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish my review' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Network problem');
  expect(screen.queryByText('We could not open this link')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Your review')).toHaveValue('Bright and easy to fit');

  fireEvent.click(screen.getByRole('button', { name: 'Publish my review' }));
  expect(await screen.findByText('Thank you')).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(2);
});

it('a link that does not open still says so', async () => {
  (apiClient.get as jest.Mock).mockRejectedValueOnce(new Error('This link has expired'));
  render(<ReviewByLinkPage />);
  expect(await screen.findByText('We could not open this link')).toBeInTheDocument();
  expect(screen.getByText('This link has expired')).toBeInTheDocument();
});
