import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import BookingForm from './BookingForm';
import apiClient from '@/lib/api';
import { CURRENT_PREORDER_TERMS_VERSION } from '@/lib/legal/legalVersions';
import { PREORDER_CHECKBOX_LABEL } from '@/lib/legal/preOrderTerms';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('@/lib/hooks/useRequireAuth', () => ({ useRequireAuth: jest.fn() }));
const mockUser = { name: 'Asha Menon', accountType: 'individual', business: null };
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: mockUser, isAuthenticated: true }) }));
jest.mock('react-hot-toast', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
const quote = {
  product: { id: 'p1', name: 'Profender APEX kit', image: null }, variant: null,
  price: 185000, token: 92500, balance: 92500, tokenPercent: 50, termsVersion: CURRENT_PREORDER_TERMS_VERSION,
};
const type = (name: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

async function filled() {
  render(<BookingForm productId="p1" variantId={null} slug="apex" />);
  await screen.findByRole('button', { name: /92,500.*token/ });
  type('Make', 'Toyota'); type('Model', 'Hilux'); type('Variant', 'High 4x4 AT'); type('Year', '2025');
  type('Changes made to the vehicle', 'None');
  type(/House/, 'Rose Villa'); type(/Street/, 'MG Road, Edappally'); type(/Landmark/, 'Opp. Lulu Mall');
  type('Mobile number', '9876543210'); type('City', 'Kochi'); type('State', 'Kerala'); type('PIN code', '682024');
}
const box = () => screen.getByLabelText(PREORDER_CHECKBOX_LABEL);
const pay = () => fireEvent.click(screen.getByRole('button', { name: /token/ }));

beforeEach(() => {
  jest.clearAllMocks();
  get.mockResolvedValue({ quote });
});

it('shows the server\'s token and balance, and the consent box starts unticked', async () => {
  await filled();
  expect(screen.getByText(/92,500.*plus freight/)).toBeInTheDocument();
  expect(box()).not.toBeChecked();
  pay();
  expect(await screen.findByRole('alert')).toHaveTextContent('accept the Pre-Order Terms');
  expect(post).not.toHaveBeenCalled();
});

it('asks for the vehicle details, including modifications', async () => {
  await filled();
  type('Changes made to the vehicle', '');
  fireEvent.click(box());
  pay();
  expect(await screen.findByRole('alert')).toHaveTextContent('None');
  expect(post).not.toHaveBeenCalled();
});

it('sends what was agreed; after a refusal it reloads the price, unticks the box, and a plain retry keeps its key', async () => {
  post.mockRejectedValue(new Error('The price is now ₹1,90,000'));
  await filled();
  fireEvent.click(box());
  pay();
  expect(await screen.findByRole('alert')).toHaveTextContent('₹1,90,000');
  const [url, body, options] = post.mock.calls[0];
  expect(url).toBe('/pre-orders');
  expect(body).toMatchObject({
    productId: 'p1', shownPrice: 185000, acceptPreOrderTerms: true, termsVersion: CURRENT_PREORDER_TERMS_VERSION,
    vehicle: { make: 'Toyota', year: 2025, modifications: 'None' }, buyer: { type: 'individual' },
    shippingAddress: { fullName: 'Asha Menon', postalCode: '682024' },
  });
  expect(body).not.toHaveProperty('token');
  expect(get).toHaveBeenCalledTimes(2);
  expect(box()).not.toBeChecked();

  fireEvent.click(box());
  pay();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][2]).toEqual(options);
});

it('a business needs a valid GSTIN', async () => {
  await filled();
  fireEvent.click(screen.getByLabelText(/buying for a business/));
  type('Registered legal name', 'ABC Motors');
  type('GSTIN', '27AAPFU0939F1ZZ');
  fireEvent.click(box());
  pay();
  expect(await screen.findByRole('alert')).toHaveTextContent(/GSTIN/i);
  expect(post).not.toHaveBeenCalled();
});

it('says why when the product cannot be pre-ordered', async () => {
  get.mockRejectedValue(new Error('This product cannot be pre-ordered right now.'));
  render(<BookingForm productId="p1" variantId={null} slug="apex" />);
  expect(await screen.findByText(/cannot be pre-ordered/)).toBeInTheDocument();
});
