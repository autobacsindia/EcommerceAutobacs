import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TradePricePanel from './TradePricePanel';
import apiClient from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));
jest.mock('@/context/AuthContext', () => ({ useAuth: jest.fn() }));

const get = apiClient.get as jest.Mock;
const put = apiClient.put as jest.Mock;
const asUser = (user: unknown) => (useAuth as jest.Mock).mockReturnValue({ user });
const none = { price: null, breaks: [], variants: [] };

beforeEach(() => {
  asUser({ role: 'admin' });
  get.mockReset().mockResolvedValue({ tradePrice: none });
  put.mockReset();
});

it('shows nothing to the marketing team and does not ask the server', () => {
  asUser({ role: 'staff', staff: { team: 'marketing', isHead: true } });
  const { container } = render(<TradePricePanel productId="p1" />);
  expect(container).toBeEmptyDOMElement();
  expect(get).not.toHaveBeenCalled();
});

it('saves a price with a quantity price and shows what the server stored', async () => {
  put.mockResolvedValue({ tradePrice: { price: 900, breaks: [{ minQty: 10, price: 850 }], variants: [] } });
  render(<TradePricePanel productId="p1" />);
  fireEvent.change(await screen.findByLabelText('Trade price for this product'), { target: { value: ' 900 ' } });
  fireEvent.click(screen.getByRole('button', { name: /Add a quantity price/ }));
  fireEvent.change(screen.getByLabelText('Quantity 1 for this product'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Quantity price 1 for this product'), { target: { value: '850' } });
  fireEvent.click(screen.getByRole('button', { name: /Add a quantity price/ })); // left empty: not sent
  fireEvent.click(screen.getByRole('button', { name: 'Save trade price' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/products/p1/trade-price', { price: '900', breaks: [{ minQty: '10', price: '850' }] }));
  expect(await screen.findByText('Trade price saved.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Quantity 2 for this product')).toBeNull();
});

it('prices each model of a product with models', async () => {
  get.mockResolvedValue({ tradePrice: { ...none, variants: [{ variantId: 'a', price: 400, breaks: [] }] } });
  put.mockResolvedValue({ tradePrice: none });
  render(<TradePricePanel productId="p1" hasModels models={[{ _id: 'a', label: 'Red', price: 500 }, { _id: 'b', label: 'Blue', price: 600 }]} />);
  expect(await screen.findByLabelText('Trade price for Red')).toHaveValue('400');
  fireEvent.change(screen.getByLabelText('Trade price for Blue'), { target: { value: '450' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save trade price' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/products/p1/trade-price', {
    variants: [{ variantId: 'a', price: '400', breaks: [] }, { variantId: 'b', price: '450', breaks: [] }],
  }));
});

it('keeps what was typed and shows why the server refused it', async () => {
  put.mockRejectedValue(new Error("Trade price: the trade price can't be above the website price (₹1000)."));
  render(<TradePricePanel productId="p1" />);
  fireEvent.change(await screen.findByLabelText('Trade price for this product'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save trade price' }));
  expect(await screen.findByText(/can't be above the website price/)).toBeInTheDocument();
  expect(screen.getByLabelText('Trade price for this product')).toHaveValue('5000');
});

it('never offers a save over a price it could not load', async () => {
  get.mockRejectedValueOnce(new Error('offline'));
  render(<TradePricePanel productId="p1" />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save trade price' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: 'Save trade price' })).toBeInTheDocument();
});
