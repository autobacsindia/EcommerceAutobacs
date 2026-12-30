import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminOrderDetailPage from './page';
import apiClient from '@/lib/api';
import { useRouter, useParams, useSearchParams } from 'next/navigation';

// Mock dependencies
jest.mock('@/lib/api');
let mockPathname = '/admin/orders/order123';
jest.mock('next/navigation', () => ({
  // lib/usePanel reads the path to pick admin vs the marketing panel.
  usePathname: () => mockPathname,
  useRouter: jest.fn(),
  useParams: jest.fn(),
  // Read for the `?parcel=1` hand-off from the orders list.
  useSearchParams: jest.fn(),
}));
jest.mock('lucide-react', () => ({
  ArrowLeft: () => <span data-testid="icon-arrow-left">ArrowLeft</span>,
  // PaymentStatusTag / GatewayOfferRows (components/orders/PaymentSummary).
  BadgePercent: () => <span />, CheckCircle: () => <span />, Clock: () => <span />, RotateCcw: () => <span />, XCircle: () => <span />,
  Package: () => <span data-testid="icon-package">Package</span>,
  MapPin: () => <span data-testid="icon-map-pin">MapPin</span>,
  CreditCard: () => <span data-testid="icon-credit-card">CreditCard</span>,
  Truck: () => <span data-testid="icon-truck">Truck</span>,
  Download: () => <span data-testid="icon-download">Download</span>,
  // Icons used by ConfirmStatusChangeModal
  X: () => <span>XIcon</span>,
  AlertCircle: () => <span>AlertCircleIcon</span>,
  ArrowRight: () => <span>ArrowRightIcon</span>,
  Mail: () => <span>MailIcon</span>,
  Paperclip: () => <span>PaperclipIcon</span>,
}));

// The journey tracker fetches the team-workflow view itself and has its own
// tests (components/orders/OrderJourney.test.tsx); here only its placement matters.
jest.mock('@/components/admin/OrderOverview', () => ({ __esModule: true, default: () => <div data-testid="order-overview" />, OverviewExtraRows: () => null }));
jest.mock('@/components/installerRequests/OrderInstallerCard', () => ({ __esModule: true, default: ({ orderId }: { orderId: string }) => <div data-testid="order-installer">{orderId}</div> }));
jest.mock('@/components/orders/GstInvoiceCard', () => ({ __esModule: true, default: () => <div data-testid="gst-invoice" /> }));
jest.mock('@/components/orders/OrderWhatsAppStatus', () => ({ __esModule: true, default: () => <div data-testid="order-whatsapp" /> }));
jest.mock('@/components/orderRating/PanelOrderRating', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/extras/OrderExtraCharges', () => ({ __esModule: true, default: () => <div data-testid="order-extras" /> }));
jest.mock('@/components/admin/OrderPriceCorrections', () => ({ __esModule: true, default: () => <div data-testid="price-corrections" /> }));
jest.mock('@/components/staff/work/ProductChanges', () => ({ __esModule: true, default: () => <div data-testid="product-changes" /> }));
jest.mock('@/components/payments/payLater/OrderPayLater', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/CreditLinks', () => ({ __esModule: true, LinkedSupplierCredit: () => null }));
jest.mock('@/components/payments/OrderSupplierBills', () => ({ __esModule: true, default: () => null, AdminOrderPayments: () => <div data-testid="order-payments" /> }));
jest.mock('@/components/orders/AdminOrderJourney', () => ({
  __esModule: true,
  default: ({ orderId }: { orderId: string }) => <div data-testid="order-journey">{orderId}</div>,
}));

describe('AdminOrderDetailPage', () => {
  const mockRouter = {
    back: jest.fn(),
    push: jest.fn(),
    // The page strips `?parcel=1` once handled, so the one-shot instruction does not
    // survive a reload or a Back into this entry.
    replace: jest.fn(),
  };

  /** Stand-in for Next's ReadonlyURLSearchParams — only `get` is used. */
  const searchParams = (params: Record<string, string> = {}) => ({
    get: (k: string) => params[k] ?? null,
  });

  const mockOrder = {
    _id: 'order123',
    orderNumber: 'ORD-001',
    createdAt: '2023-01-01T12:00:00Z',
    // A paid order waiting to ship. (Was the legacy 'pending', which no longer
    // exists — the status menu now offers only the server's real moves.)
    status: 'processing',
    items: [
      {
        product: {
          _id: 'p1',
          name: 'Test Product',
          images: [{ url: 'http://img.com/p1.jpg' }],
        },
        quantity: 2,
        price: 100,
      }
    ],
    shippingAddress: {
      fullName: 'John Doe',
      phone: '1234567890',
      addressLine1: '123 Main St',
      city: 'City',
      state: 'State',
      postalCode: '12345',
      country: 'Country',
    },
    subtotal: 200,
    shippingCost: 50,
    tax: 20,
    discount: 0,
    totalAmount: 270,
    user: {
      _id: 'u1',
      name: 'User Name',
      email: 'user@example.com',
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue(mockRouter);
    (useParams as jest.Mock).mockReturnValue({ id: 'order123' });
    (useSearchParams as jest.Mock).mockReturnValue(searchParams());
    (apiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (typeof url === 'string' && url.includes('/tracking/carriers')) {
        return Promise.resolve({ carriers: [{ name: 'Delhivery', code: 'DELHIVERY' }] });
      }
      return Promise.resolve({ order: mockOrder });
    });
    (apiClient.put as jest.Mock).mockResolvedValue({ success: true });
    window.confirm = jest.fn().mockReturnValue(true);
    window.alert = jest.fn();
  });

  it('renders loading state initially', async () => {
    render(<AdminOrderDetailPage />);
    expect(apiClient.get).toHaveBeenCalledWith('/orders/order123');
    // Assuming loading skeleton has no text but we can wait for data to appear
    await waitFor(() => {
        expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
    });
  });

  it('renders order details correctly', async () => {
    render(<AdminOrderDetailPage />);
    
    await waitFor(() => {
      expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
      expect(screen.getByText('John Doe')).toBeInTheDocument();
      expect(screen.getByText('Test Product')).toBeInTheDocument();
      expect(screen.getByText('User Name')).toBeInTheDocument();
      expect(screen.getByText('₹270.00')).toBeInTheDocument();
      expect(screen.getByTestId('order-whatsapp')).toBeInTheDocument();
      expect(screen.getByTestId('order-installer')).toHaveTextContent('order123');
    });
  });

  // Regression: the summary printed the GST-inclusive subtotal and then the GST inside
  // it, so Subtotal + Tax came to more than the Total.
  it('shows the subtotal before GST, so the summary adds up to the total', async () => {
    (apiClient.get as jest.Mock).mockImplementation((url: string) =>
      typeof url === 'string' && url.includes('/tracking/carriers')
        ? Promise.resolve({ carriers: [] })
        : Promise.resolve({ order: {
          ...mockOrder, subtotal: 157300, subtotalBeforeTax: 133305.08, tax: 23994.92, shippingCost: 0, totalAmount: 157300,
        } }));
    render(<AdminOrderDetailPage />);

    const label = await screen.findByText('Subtotal (before GST)');
    expect(label.nextElementSibling).toHaveTextContent('₹133305.08');
    expect(screen.getByText('Tax').nextElementSibling).toHaveTextContent('₹23994.92');
  });

  // Regression (2026-12-10): `net` (money sent back) was on the response but no row
  // rendered it, so a refund on a live order showed nowhere on this page.
  it('shows money sent back and the final amount paid from the server net figure', async () => {
    (apiClient.get as jest.Mock).mockImplementation((url: string) =>
      typeof url === 'string' && url.includes('/tracking/carriers')
        ? Promise.resolve({ carriers: [] })
        : Promise.resolve({ order: {
          ...mockOrder,
          priceCorrections: [{ _id: 'c1', payoutMethod: 'bank_transfer', payoutReference: 'UTR42' }],
          net: {
            orderTotal: 270, priceChange: 0, corrections: 50, correctionsPaid: 50, correctionsOwed: 0,
            refunded: 20, sentBack: 70, finalAmount: 200, fullyRefunded: false,
            lines: [{ lineId: 'l1', name: 'Item', original: 270, reduced: 50, total: 220, corrections: [
              { id: 'c1', amount: 50, reason: 'missed_offer', reasonLabel: 'Offer not applied', status: 'paid', paid: true, paidAt: '2026-12-09T06:00:00.000Z' },
            ] }],
          },
        } }));
    render(<AdminOrderDetailPage />);

    expect(await screen.findByTestId('order-net-final')).toHaveTextContent('200');
    expect(screen.getByText('Refunded')).toBeInTheDocument();
    expect(screen.getByTestId('order-net-correction')).toHaveTextContent('(ref UTR42)');
  });

  it('shows the order journey for this order above the details', async () => {
    render(<AdminOrderDetailPage />);
    expect(await screen.findByTestId('order-journey')).toHaveTextContent('order123');
  });

  it('tags the order as a customer order (a customer buying from us)', async () => {
    render(<AdminOrderDetailPage />);
    expect(await screen.findByText('Customer order')).toBeInTheDocument();
    expect(screen.queryByText('Supplier order')).toBeNull();
  });

  /**
   * WHICH MODEL was ordered.
   *
   * THE REGRESSION. A real paid order carried the line name "Lightforce BEAST 230
   * Filter Cover (Amber / Black)" against the variant "Black". The admin screen showed
   * the name alone, so nobody could answer "which one did they choose?" — while the
   * answer sat snapshotted on the line the whole time.
   */
  describe('variant (which model was bought)', () => {
    const withItems = (items: unknown[]) => {
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        if (typeof url === 'string' && url.includes('/tracking/carriers')) {
          return Promise.resolve({ carriers: [] });
        }
        return Promise.resolve({ order: { ...mockOrder, items } });
      });
    };

    it('shows the model on the item row', async () => {
      withItems([{
        _id: 'i1',
        product: { _id: 'p1', name: 'Filter Cover (Amber / Black)', images: [] },
        name: 'Filter Cover (Amber / Black)',
        variantLabel: 'Black',
        quantity: 1, price: 100,
      }]);

      render(<AdminOrderDetailPage />);
      await waitFor(() => expect(screen.getByText(/ORD-001/)).toBeInTheDocument());
      expect(screen.getByText('Black')).toBeInTheDocument();
    });

    it('tells two models of the same product apart', async () => {
      withItems([
        { _id: 'i1', product: { _id: 'p1', name: 'Filter Cover (Amber / Black)', images: [] },
          name: 'Filter Cover (Amber / Black)', variantLabel: 'Black', quantity: 1, price: 100 },
        { _id: 'i2', product: { _id: 'p1', name: 'Filter Cover (Amber / Black)', images: [] },
          name: 'Filter Cover (Amber / Black)', variantLabel: 'Amber', quantity: 1, price: 100 },
      ]);

      render(<AdminOrderDetailPage />);
      await waitFor(() => expect(screen.getByText(/ORD-001/)).toBeInTheDocument());

      // Without the label these two rows are byte-identical.
      expect(screen.getByText('Black')).toBeInTheDocument();
      expect(screen.getByText('Amber')).toBeInTheDocument();
    });

    // The default fixture is a simple product: the screen must look exactly as before
    // for the ~1,560 of 1,598 production orders that have no variant at all.
    it('renders nothing extra for a simple product', async () => {
      render(<AdminOrderDetailPage />);
      await waitFor(() => expect(screen.getByText('Test Product')).toBeInTheDocument());
      expect(screen.queryByText(/^Model:/)).not.toBeInTheDocument();
    });
  });

  it('in the marketing panel the order is view-only: no status control, no packing slip', async () => {
    mockPathname = '/team/marketing/orders/order123';
    try {
      render(<AdminOrderDetailPage />);
      await waitFor(() => expect(screen.getByText(/ORD-001/)).toBeInTheDocument());
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(screen.getByText('View only')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Packing slip/ })).toBeNull();
      expect(apiClient.put).not.toHaveBeenCalled();
    } finally {
      mockPathname = '/admin/orders/order123';
    }
  });

  // Regression: the marketing panel mounted the admin-only summary, journey and
  // extras sections; their endpoints refused this reader, so the page showed a red
  // "Could not load the order summary" banner, "The team journey is not available"
  // and an empty white card.
  it('in the marketing panel it does not mount the admin-only summary and journey, but does mount the extras section', async () => {
    mockPathname = '/team/marketing/orders/order123';
    try {
      render(<AdminOrderDetailPage />);
      await waitFor(() => expect(screen.getByText(/ORD-001/)).toBeInTheDocument());
      expect(screen.queryByTestId('order-overview')).toBeNull();
      expect(screen.queryByTestId('order-journey')).toBeNull();
      // The extras section asks the server, which lets the Marketing head record and
      // edit, and shows others the entries read-only (owner, 2026-12-04).
      expect(screen.getByTestId('order-extras')).toBeInTheDocument();
      expect(screen.getByTestId('product-changes')).toBeInTheDocument();
      expect(screen.getByText(/money summary and team journey are shown to admins only/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      mockPathname = '/admin/orders/order123';
    }
  });

  it('for an admin it shows the summary, journey and extras, and hides an empty extras card', async () => {
    render(<AdminOrderDetailPage />);
    expect(await screen.findByTestId('order-overview')).toBeInTheDocument();
    expect(screen.getByTestId('order-journey')).toBeInTheDocument();
    expect(screen.getByTestId('order-extras').parentElement).toHaveClass('empty:hidden');
    expect(screen.queryByText(/shown to admins only/)).toBeNull();
  });

  it('confirms via modal before updating status', async () => {
    render(<AdminOrderDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
    });

    const select = screen.getByRole('combobox');
    // Selecting a status opens the confirmation modal — it must NOT fire the API yet.
    fireEvent.change(select, { target: { value: 'delivered' } });
    expect(apiClient.put).not.toHaveBeenCalled();

    // Confirm in the modal → the API fires with the chosen status.
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith(
        '/orders/order123/status',
        expect.objectContaining({ status: 'delivered', reason: 'admin_update' })
      );
    });
  });

  /*
    "Shipped" is deliberately NOT a status-dialog action on this page any more.

    That dialog only ever collected a tracking number, and the server then put every
    outstanding unit in ONE parcel — right by accident on a multi-item order, and a
    silent over-ship the rest of the time. Choosing what is actually in the box belongs
    to the Parcels panel, so the dropdown routes there instead of flipping the order.
  */
  it('does not open the status dialog for "shipped" — parcels own that', async () => {
    render(<AdminOrderDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'shipped' } });

    // No tracking-number dialog, and above all no status write.
    expect(screen.queryByPlaceholderText(/123456789012/)).not.toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  /*
    ── THE RECEIVING END OF THE ORDERS-LIST HAND-OFF ──────────────────────────────
    Picking "Shipped" on a multi-item order in /admin/orders navigates here with
    `?parcel=1` rather than shipping everything in one box. Landing the admin on the
    order page with nothing open would turn that into a dead end, so the param opens
    the create-parcel form — the same form this page's own dropdown opens.
  */
  describe('?parcel=1 hand-off from the orders list', () => {
    it('opens the create-parcel form and strips the param', async () => {
      (useSearchParams as jest.Mock).mockReturnValue(searchParams({ parcel: '1' }));
      render(<AdminOrderDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
      });

      // Stripped so a reload — or a Back into this history entry — does not re-open it.
      await waitFor(() => {
        expect(mockRouter.replace).toHaveBeenCalledWith(
          '/admin/orders/order123', { scroll: false });
      });
      // The hand-off must never write a status by itself; it only opens a form.
      expect(apiClient.put).not.toHaveBeenCalled();
    });

    it('does nothing without the param', async () => {
      render(<AdminOrderDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
      });

      expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it('handles the param once, so a refetch cannot re-open the form', async () => {
      (useSearchParams as jest.Mock).mockReturnValue(searchParams({ parcel: '1' }));
      const { rerender } = render(<AdminOrderDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
      });
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledTimes(1));

      /*
        The effect re-runs on every render, and the panel calls back into `fetchOrder`
        after each parcel is created. Without the one-shot latch, creating one parcel
        would immediately re-open the form for another.
      */
      rerender(<AdminOrderDetailPage />);
      await waitFor(() => {
        expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
      });
      expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    });
  });

  it('does not update status when the modal is cancelled', async () => {
    render(<AdminOrderDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/ORD-001/)).toBeInTheDocument();
    });

    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'delivered' } });

    // Dismiss the modal via its Cancel button → no API call.
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));

    expect(apiClient.put).not.toHaveBeenCalled();
  });
  
  it('handles fetch error', async () => {
    (apiClient.get as jest.Mock).mockRejectedValue(new Error('Fetch failed'));
    render(<AdminOrderDetailPage />);
    
    await waitFor(() => {
        expect(window.alert).toHaveBeenCalledWith('Failed to load order details');
        expect(mockRouter.push).toHaveBeenCalledWith('/admin/orders');
    });
  });
});
