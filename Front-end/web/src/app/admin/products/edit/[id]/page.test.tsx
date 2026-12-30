import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import EditProductPage from './page';
import apiClient from '@/lib/api';
import { useRouter, useParams } from 'next/navigation';

// The page uses TanStack Query's useQueryClient (to invalidate the admin product
// list after an edit), so renders must be wrapped in a QueryClientProvider.
const renderWithClient = (ui: React.ReactElement) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

// Mock apiClient
jest.mock('@/lib/api');
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));

// Mock useRouter and useParams
jest.mock('next/navigation', () => ({
  // lib/usePanel reads the path to pick admin vs the marketing panel.
  usePathname: () => '/admin/products',
  useRouter: jest.fn(),
  useParams: jest.fn(),
  // ?returnTo= — the list view to go back to after saving.
  useSearchParams: () => new URLSearchParams(),
}));

// Mock icons
// Spread the real set so child components get the icons they need.
jest.mock('lucide-react', () => ({
  ...jest.requireActual('lucide-react'),
  ArrowLeft: () => <span data-testid="icon-arrow-left">ArrowLeft</span>,
  Upload: () => <span data-testid="icon-upload">Upload</span>,
  Plus: () => <span data-testid="icon-plus">Plus</span>,
  Minus: () => <span data-testid="icon-minus">Minus</span>,
  X: () => <span data-testid="icon-x">X</span>,
}));

// Mock URL.createObjectURL
global.URL.createObjectURL = jest.fn(() => 'blob:mock-url');

/** Minimal Response stand-in: jsdom has no fetch/Response globals. */
const fetchResponse = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Map<string, string>(),
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const mockFetch = jest.fn();

/** The FormData body of the multipart PUT that saved the product. */
const savedForm = (): FormData => {
  const call = mockFetch.mock.calls.find(([, init]) => init?.method === 'PUT');
  if (!call) throw new Error('No PUT request was made');
  return call[1].body as FormData;
};

describe('EditProductPage', () => {
  const mockPush = jest.fn();
  const mockBack = jest.fn();
  const mockProductId = 'prod1';

  const mockCategories = [
    { _id: 'cat1', name: 'Category 1' },
    { _id: 'cat2', name: 'Suspension' },
  ];

  const mockVehicles = [
    { _id: 'veh1', make: 'Toyota', model: 'Corolla' },
    { _id: 'veh2', make: 'Honda', model: 'Civic' },
  ];

  const mockProduct = {
    _id: mockProductId,
    name: 'Existing Product',
    description: 'Existing Description',
    shortDescription: 'Short Desc',
    price: 150,
    originalPrice: 200,
    category: { _id: 'cat1', name: 'Category 1' },
    brand: 'Toyota',
    stock: 'in',
    sku: 'SKU123',
    isFeatured: true,
    isFastMoving: false,
    isActive: true,
    images: [],
    compatibleVehicles: ['veh1'],
    features: ['Feature 1'],
    whyChoose: ['Reliable – built to last'],
    specifications: [{ key: 'Material', value: 'Steel' }],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue({
      push: mockPush,
      back: mockBack,
    });
    (useParams as jest.Mock).mockReturnValue({ id: mockProductId });
    
    // Default mocks for API calls
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      if (url === '/categories/admin/all?counts=false') {
        return Promise.resolve({ data: mockCategories });
      }
      // The fitment picker reads the UNCACHED admin list, not the public
      // '/vehicles' — a public, browser-cacheable response hid newly created
      // vehicles from the editor for up to 30 minutes.
      if (url === '/vehicles/admin/list') {
        return Promise.resolve({ vehicles: mockVehicles });
      }
      if (url === `/products/${mockProductId}`) {
        return Promise.resolve({ product: mockProduct });
      }
      return Promise.resolve({});
    });
    
    (apiClient.put as jest.Mock).mockResolvedValue({ success: true });
    window.alert = jest.fn();

    // The page loads the product from the admin-fetch endpoint and saves it as a
    // multipart PUT, both through the browser's fetch rather than apiClient.
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === `/api/v1/products/${mockProductId}/admin-fetch`) {
        return Promise.resolve(fetchResponse({ product: mockProduct }));
      }
      if (url === `/api/v1/products/${mockProductId}` && init?.method === 'PUT') {
        return Promise.resolve(fetchResponse({ success: true, product: mockProduct }));
      }
      return Promise.resolve(fetchResponse({}));
    });
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  afterAll(() => {
    // jsdom has no fetch of its own; don't leak the mock into other suites.
    delete (global as { fetch?: unknown }).fetch;
  });

  it('renders form populated with product data', async () => {
    renderWithClient(<EditProductPage />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Existing Product');
      expect(screen.getByLabelText(/^Price/i)).toHaveValue(150);
      // Categories are a multi-select; each selected one renders as a removable chip.
      expect(screen.getByRole('button', { name: 'Remove Category 1' })).toBeInTheDocument();
    });
  });

  it('handles input changes', async () => {
    renderWithClient(<EditProductPage />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Existing Product');
    });

    fireEvent.change(screen.getByLabelText(/Product Name/i), { target: { value: 'Updated Product' } });
    expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Updated Product');
  });

  it('handles form submission', async () => {
    renderWithClient(<EditProductPage />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Existing Product');
    });

    // Update some fields
    fireEvent.change(screen.getByLabelText(/Product Name/i), { target: { value: 'Updated Product' } });
    fireEvent.change(screen.getByLabelText(/^Price/i), { target: { value: '180' } });

    // Find submit button (usually "Save Changes" or similar, but let's check code or guess "Update Product" or "Save")
    // In Create it was "Create Product", here it might be "Update Product" or just "Save".
    // I will guess generic button role in form.
    // The previous file had: {submitting ? 'Creating...' : 'Create Product'}
    // This file likely has: {submitting ? 'Updating...' : 'Update Product'} or 'Save Changes'
    // I'll assume 'Update Product' or check the button.
    
    const submitButton = screen.getByRole('button', { name: /Update Product|Save/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('Product updated successfully');
    });
    const form = savedForm();
    expect(form.get('name')).toBe('Updated Product');
    expect(form.get('price')).toBe('180');
    expect(mockPush).toHaveBeenCalledWith('/admin/products');
  });

  it('saves the pre-order choice only while the product is on backorder', async () => {
    renderWithClient(<EditProductPage />);
    await waitFor(() => expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Existing Product'));
    const box = () => screen.getByLabelText(/pre-order this product/i) as HTMLInputElement;
    expect(box()).toBeDisabled();
    expect(box()).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(/^stock/i), { target: { value: 'backorder' } });
    fireEvent.click(box());
    expect(box()).toBeChecked();

    // In stock again: shown and saved as off.
    fireEvent.change(screen.getByLabelText(/^stock/i), { target: { value: 'in' } });
    expect(box()).not.toBeChecked();
    fireEvent.change(screen.getByLabelText(/^stock/i), { target: { value: 'backorder' } });

    fireEvent.click(screen.getByRole('button', { name: /Update Product|Save/i }));
    await waitFor(() => expect(JSON.parse(String(savedForm().get('preOrder')))).toEqual({ enabled: true }));
  });

  it('handles offer date validation', async () => {
    renderWithClient(<EditProductPage />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Feature on offers page/i)).toBeInTheDocument();
    });

    const offerCheckbox = screen.getByLabelText(/Feature on offers page/i);
    fireEvent.click(offerCheckbox);

    await waitFor(() => {
      expect(screen.getByLabelText(/Offer Start Date/i)).toBeInTheDocument();
    });

    // Set invalid dates (end before start)
    fireEvent.change(screen.getByLabelText(/Offer Start Date/i), { target: { value: '2023-01-02T10:00' } });
    fireEvent.change(screen.getByLabelText(/Offer End Date/i), { target: { value: '2023-01-01T10:00' } });

    const submitButton = screen.getByRole('button', { name: /Update Product|Save/i });
    fireEvent.click(submitButton);

    expect(window.alert).toHaveBeenCalledWith('Offer End Date must be after Offer Start Date');
    expect(mockFetch.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });

  // Pinned to India so it fails on a UTC machine (CI) too.
  it('shows a stored offer window in local time', async () => {
    const offset = jest.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);
    try {
      mockFetch.mockResolvedValue(fetchResponse({
        product: {
          ...mockProduct,
          isOfferFeatured: true,
          offerStartDate: '2026-12-30T04:30:00.000Z',
          offerEndDate: '2026-12-31T18:29:00.000Z',
        },
      }));
      const { container } = renderWithClient(<EditProductPage />);
      const field = (name: string) => container.querySelector(`input[name="${name}"]`);

      await waitFor(() => expect(field('offerStartDate')).toHaveValue('2026-12-30T10:00'));
      expect(field('offerEndDate')).toHaveValue('2026-12-31T23:59');
    } finally {
      offset.mockRestore();
    }
  });

  it('sends the offer window as absolute UTC instants', async () => {
    renderWithClient(<EditProductPage />);
    await waitFor(() => expect(screen.getByLabelText(/Product Name/i)).toHaveValue('Existing Product'));

    fireEvent.click(screen.getByLabelText(/Feature on offers page/i));
    fireEvent.change(await screen.findByLabelText(/Offer Start Date/i), { target: { value: '2026-12-30T10:00' } });
    fireEvent.change(screen.getByLabelText(/Offer End Date/i), { target: { value: '2026-12-31T23:59' } });
    fireEvent.click(screen.getByRole('button', { name: /Update Product|Save/i }));

    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Product updated successfully'));
    const form = savedForm();
    expect(form.get('offerStartDate')).toBe(new Date('2026-12-30T10:00').toISOString());
    expect(form.get('offerEndDate')).toBe(new Date('2026-12-31T23:59').toISOString());
  });
});
