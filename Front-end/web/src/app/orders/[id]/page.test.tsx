import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OrderDetailPage from './page';
import { useAuth } from '@/context/AuthContext';
import orderService from '@/lib/services/orderService';
import { useRazorpay } from '@/hooks/useRazorpay';
import { useCart } from '@/context/CartContext';
import { useRouter, useParams } from 'next/navigation';

// GET /returns/my-returns?orderId= — the per-order return tracker. Empty by default.
const mockApiGet = jest.fn();
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return { ...actual, __esModule: true, default: { get: (...a: unknown[]) => mockApiGet(...a), post: jest.fn() } };
});

// The page reads its returns through TanStack Query, so every render needs a client.
const renderPage = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><OrderDetailPage /></QueryClientProvider>);
};

// Mock dependencies
jest.mock('@/context/AuthContext');
jest.mock('@/context/CartContext');
jest.mock('@/lib/services/orderService');
jest.mock('@/hooks/useRazorpay');
jest.mock('next/navigation', () => ({
  useRouter: jest.fn(),
  useParams: jest.fn(),
  // useRequireAuth reads the pathname to build the /login?redirect= destination.
  usePathname: () => '/orders/order123',
}));
jest.mock('next/link', () => {
  return ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  );
});
jest.mock('react-hot-toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

// Mock child components
jest.mock('@/components/orders/CancelOrderModal', () => () => <div data-testid="cancel-modal" />);
// Captures what the page hands the return form: which lines, and how many were left out.
const mockReturnModalProps = jest.fn();
jest.mock('@/components/orders/ReturnRequestModal', () => (props: Record<string, unknown>) => {
  mockReturnModalProps(props);
  return <div data-testid="return-modal" />;
});
jest.mock('@/components/reviews/WriteReviewModal', () => () => <div data-testid="review-modal" />);
jest.mock('@/components/tracking/TimelineProgress', () => ({ TimelineProgress: () => <div data-testid="timeline" /> }));
jest.mock('@/components/skeletons/OrderDetailSkeleton', () => () => <div data-testid="skeleton" />);
jest.mock('@/components/orders/OrderParcels', () => () => <div data-testid="parcels" />);

// Mock icons
// The FAQ strip explains refunds in general words ("are refunded by bank transfer"), which
// would answer this file's checks about THIS order's refund. It has its own tests.
jest.mock('@/components/faq/FaqSection', () => ({
  __esModule: true,
  default: ({ place }: { place: string }) => <div data-testid={`faq-${place}`} />,
}));

jest.mock('lucide-react', () => {
  const IconMock = () => <span />;
  return {
    ArrowLeft: IconMock,
    MapPin: IconMock,
    Copy: IconMock,
    Check: IconMock,
    ExternalLink: IconMock,
    CreditCard: IconMock,
    Package: IconMock,
    Truck: IconMock,
    CheckCircle: IconMock,
    XCircle: IconMock,
    Clock: IconMock,
    AlertCircle: IconMock,
    Download: IconMock,
    RotateCcw: IconMock,
    X: IconMock,
    Trash2: IconMock,
    RefreshCcw: IconMock,
    ShoppingCart: IconMock,
    Star: IconMock,
    HelpCircle: IconMock,
    ChevronDown: IconMock,
    Search: IconMock,
    Filter: IconMock,
    Eye: IconMock,
    AlertTriangle: IconMock,
    MessageSquare: IconMock,
  };
});

describe('OrderDetailPage', () => {
  const mockUser = {
    _id: 'u1',
    name: 'John Doe',
    email: 'john@example.com',
    role: 'user',
  };

  const mockOrder = {
    _id: '64b7f0c2a1b2c3d412345678',
    orderNumber: 'ORD-001',
    status: 'delivered',
    totalAmount: 150,
    subtotal: 140,
    shippingCost: 10,
    tax: 0,
    discount: 0,
    createdAt: '2023-01-01T00:00:00Z',
    shippingAddress: {
      fullName: 'John Doe',
      phone: '1234567890',
      addressLine1: '123 Main St',
      city: 'City',
      state: 'State',
      postalCode: '12345',
      country: 'Country',
    },
    items: [
      {
        _id: 'item1',
        product: { _id: 'p1', name: 'Product 1', price: 150, images: [{ url: 'img.jpg' }] },
        quantity: 1,
        price: 150,
        name: 'Product 1',
        image: 'img.jpg',
      },
    ],
    payment: {
        paymentMethod: 'razorpay',
        status: 'completed'
    }
  };

  const mockProcessPayment = jest.fn();
  const mockAddToCart = jest.fn();
  const mockPush = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useAuth as jest.Mock).mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: mockUser,
    });
    (useCart as jest.Mock).mockReturnValue({
      addToCart: mockAddToCart,
    });
    (useRazorpay as jest.Mock).mockReturnValue({
      processPayment: mockProcessPayment,
      isProcessing: false,
    });
    (orderService.getOrderById as jest.Mock).mockResolvedValue(mockOrder);
    (useRouter as jest.Mock).mockReturnValue({
      push: mockPush,
    });
    (useParams as jest.Mock).mockReturnValue({ id: '12345678' });
    // Mock window.confirm
    window.confirm = jest.fn().mockReturnValue(true);
    mockApiGet.mockResolvedValue({ success: true, requests: [] });
  });

  it('renders order details', async () => {
    renderPage();
    
    await waitFor(() => {
      expect(screen.getByText('AB-12345678')).toBeInTheDocument();
      // Use text match for status since it might be capitalized or in a badge
      expect(screen.getByText((content) => content.toLowerCase().includes('delivered'))).toBeInTheDocument();
      expect(screen.getByText('Product 1')).toBeInTheDocument();
    });
  });

  // Owner decision (Dec 2026): the website issues no invoices; customers download an order summary.
  it('offers "Download order summary" (not an invoice) once paid', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({ ...mockOrder, paymentStatus: 'paid' });
    renderPage();
    const link = await screen.findByRole('link', { name: /download order summary/i });
    expect(link).toHaveAttribute('href', '/api/v1/orders/64b7f0c2a1b2c3d412345678/order-summary');
    expect(screen.queryByText(/download invoice/i)).toBeNull();
  });

  // Regression: the summary printed the GST-inclusive subtotal and then the GST inside
  // it, so Subtotal + Tax came to more than the Total.
  it('shows the subtotal before GST, so the summary adds up to the total', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({
      ...mockOrder, subtotal: 157300, subtotalBeforeTax: 133305.08, tax: 23994.92, shippingCost: 0, totalAmount: 157300,
    });
    renderPage();

    const label = await screen.findByText('Subtotal (before GST)');
    expect(label.nextElementSibling).toHaveTextContent('₹1,33,305.08');
    expect(screen.getByText('Tax').nextElementSibling).toHaveTextContent('₹23,994.92');
  });

  // Owner, 2026-12-04: a product's price changed and the customer paid the rest — the
  // line and totals show the new price, GST included; not "paid X + extra Y".
  it('shows a paid price change on the product line and in the totals', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({
      ...mockOrder, subtotal: 1999, subtotalBeforeTax: 1694.07, tax: 304.93, shippingCost: 0, totalAmount: 1999,
      items: [{ ...mockOrder.items[0], _id: 'item1', price: 1999, quantity: 1 }],
      priceUpdate: {
        lines: [{ lineId: 'item1', original: 1999, added: 500, total: 2499, unitPrice: 2499, changes: [] }],
        added: 500, taxable: 423.73, gst: 76.27, subtotalBeforeTax: 2117.8, tax: 381.2, totalAmount: 2499,
      },
    });
    renderPage();

    expect((await screen.findByText('Subtotal (before GST)')).nextElementSibling).toHaveTextContent('₹2,117.80');
    expect(screen.getByText('Tax').nextElementSibling).toHaveTextContent('₹381.20');
    expect(screen.getByText(/₹2,499(\.00)? each/)).toBeInTheDocument();
    expect(screen.getByText(/Updated price \(was ₹1,999/)).toBeInTheDocument();
    expect(screen.getByText(/Includes the price change of ₹500/)).toBeInTheDocument();
  });

  /*
    Payment audit 12 Dec 2026, fix #2: the cart is emptied when an order is created, so
    a customer whose unpaid checkout expired had to rebuild it item by item.
  */
  describe('unpaid order that can no longer be paid', () => {
    const expiredUnpaid = {
      ...mockOrder,
      status: 'awaiting_payment',
      paymentStatus: 'pending',
      holdsReleasedAt: '2026-12-12T08:00:00Z',
      payment: undefined,
      items: [
        { ...mockOrder.items[0], _id: 'item1', quantity: 2, variantId: 'v9' },
        { _id: 'item2', product: { _id: 'p2', name: 'Product 2', price: 50 }, quantity: 1, price: 50, name: 'Product 2' },
      ],
    };

    it('offers "Put all items back in cart" instead of a Retry Payment the server would refuse', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(expiredUnpaid);
      renderPage();

      expect(await screen.findByText('Put all items back in cart')).toBeInTheDocument();
      expect(screen.queryByText('Retry Payment')).not.toBeInTheDocument();
    });

    it('re-adds every line at its quantity and exact model, then opens the cart', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(expiredUnpaid);
      mockAddToCart.mockResolvedValue(undefined);
      renderPage();

      fireEvent.click(await screen.findByText('Put all items back in cart'));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/cart'));
      expect(mockAddToCart).toHaveBeenNthCalledWith(1, 'p1', 2, undefined, 'v9');
      expect(mockAddToCart).toHaveBeenNthCalledWith(2, 'p2', 1, undefined, null);
    });

    it('stays on the page and says so when nothing could be added', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(expiredUnpaid);
      mockAddToCart.mockRejectedValue(new Error('Out of stock'));
      renderPage();

      fireEvent.click(await screen.findByText('Put all items back in cart'));

      await waitFor(() => expect(jest.requireMock('react-hot-toast').toast.error).toHaveBeenCalled());
      expect(mockPush).not.toHaveBeenCalledWith('/cart');
    });

    it('is not offered while the order can still be paid', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({ ...expiredUnpaid, holdsReleasedAt: null });
      renderPage();

      expect(await screen.findByText('Retry Payment')).toBeInTheDocument();
      expect(screen.queryByText('Put all items back in cart')).not.toBeInTheDocument();
    });
  });

  it('handles buy again', async () => {
    renderPage();
    
    await waitFor(() => screen.getByText('AB-12345678'));
    
    const buyAgainButton = screen.getByText('Buy Again');
    fireEvent.click(buyAgainButton);
    
    await waitFor(() => {
      // A simple product re-adds with an explicit null variant.
      expect(mockAddToCart).toHaveBeenCalledWith('p1', 1, undefined, null);
    });
  });

  /*
    Buy Again on a VARIABLE product.

    The server resolves a variable product's price and stock from the SELECTED variant
    and rejects an add that names none ("Please select a variant before adding to cart",
    routes/cart.js resolvePurchasable). Omitting `variantId` therefore made this button
    400 on every variable product — and because the success toast fired BEFORE the
    request, the customer saw "Added to cart" followed immediately by an error for the
    same click.

    The id comes from the ORDER SNAPSHOT, so this re-adds the model they actually
    bought rather than whichever variant the product happens to list first.
  */
  it('re-adds the exact variant that was purchased', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({
      ...mockOrder,
      items: [{
        ...mockOrder.items[0],
        name: 'Filter Cover (Amber / Black)',
        variantId: 'var-black',
        variantLabel: 'Black',
      }],
    });

    renderPage();
    await waitFor(() => screen.getByText('AB-12345678'));

    // The model is on screen — the whole point of the change.
    expect(screen.getByText('Black')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Buy Again'));

    await waitFor(() => {
      expect(mockAddToCart).toHaveBeenCalledWith('p1', 1, undefined, 'var-black');
    });
  });

  it('shows the variant of each line in the item list', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({
      ...mockOrder,
      items: [
        { ...mockOrder.items[0], _id: 'i1', name: 'Filter Cover (Amber / Black)', variantId: 'v1', variantLabel: 'Black' },
        { ...mockOrder.items[0], _id: 'i2', name: 'Filter Cover (Amber / Black)', variantId: 'v2', variantLabel: 'Amber' },
      ],
    });

    renderPage();
    await waitFor(() => screen.getByText('AB-12345678'));

    // Two lines of ONE product: without the label they are the same string, which is
    // exactly the state that made a real order unreadable.
    expect(screen.getByText('Black')).toBeInTheDocument();
    expect(screen.getByText('Amber')).toBeInTheDocument();
  });

  it('renders no variant node for a simple product', async () => {
    renderPage();
    await waitFor(() => screen.getByText('AB-12345678'));
    // ~1,560 of 1,598 production orders are this case; they must look untouched.
    expect(screen.queryByText('Black')).not.toBeInTheDocument();
  });

  it('handles delete order', async () => {
    (orderService.getOrderById as jest.Mock).mockResolvedValue({
      ...mockOrder,
      status: 'cancelled',
    });
    (orderService.deleteOrder as jest.Mock).mockResolvedValue({ success: true });
    
    renderPage();
    
    await waitFor(() => screen.getByText('AB-12345678'));
    
    const deleteButton = screen.getByText('Delete Order');
    fireEvent.click(deleteButton);
    
    expect(window.confirm).toHaveBeenCalled();
    
    await waitFor(() => {
      expect(orderService.deleteOrder).toHaveBeenCalledWith('12345678');
      expect(mockPush).toHaveBeenCalledWith('/orders');
    });
  });

  /**
   * Split orders — per-item fulfilment, and the Review button that was gated on the
   * WRONG thing.
   *
   * A split order sits at `shipped` until its LAST parcel lands. The Review button used
   * to read `order.status`, so an item delivered two weeks ago stayed un-reviewable
   * until an unrelated box turned up. This is the same mistake the return window
   * already fixed one screen-full earlier; these cases stop it coming back.
   */
  describe('split shipments', () => {
    const splitOrder = {
      ...mockOrder,
      // Deliberately NOT 'delivered': this is the state the old gating got wrong.
      status: 'shipped',
      trackingNumber: 'AWB-PARCEL-1',
      carrier: { name: 'Bluedart', trackingUrl: 'https://track/1' },
      deliveredAt: '2023-02-01T00:00:00Z',
      items: [
        { ...mockOrder.items[0], _id: 'item1', name: 'Arrived Item',
          product: { _id: 'p1', name: 'Arrived Item', price: 100, images: [{ url: 'a.jpg' }] } },
        { ...mockOrder.items[0], _id: 'item2', name: 'Still Coming',
          product: { _id: 'p2', name: 'Still Coming', price: 50, images: [{ url: 'b.jpg' }] } },
      ],
      shipments: [
        { _id: 's1', status: 'delivered', deliveredAt: new Date().toISOString(),
          lines: [{ itemId: 'item1', quantity: 1 }] },
        { _id: 's2', status: 'shipped', lines: [{ itemId: 'item2', quantity: 1 }] },
      ],
    };

    // THE REGRESSION. Before the fix this found zero Review buttons.
    it('offers Review for the item that arrived, on an order still marked shipped', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(splitOrder);
      renderPage();
      await waitFor(() => screen.getByText('Arrived Item'));

      expect(screen.getAllByText('Review')).toHaveLength(1);
    });

    it('does not offer Review for the item still in transit', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(splitOrder);
      renderPage();
      await waitFor(() => screen.getByText('Still Coming'));

      // One Review button total, and it is not the second row's.
      const rows = screen.getAllByText('Review');
      expect(rows).toHaveLength(1);
      expect(screen.getByText('On its way')).toBeInTheDocument();
    });

    it('states where each line has got to', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(splitOrder);
      renderPage();
      await waitFor(() => screen.getByText('Arrived Item'));

      expect(screen.getByText(/^Delivered /)).toBeInTheDocument();
      expect(screen.getByText('On its way')).toBeInTheDocument();
    });

    /*
      The order-level tracking fields mirror PARCEL 1 ONLY. Showing them on a split
      order puts one AWB and one delivery date under "Tracking Information" directly
      above a Parcels panel listing two different ones.
    */
    it('suppresses the order-level tracking card once there are two parcels', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(splitOrder);
      renderPage();
      await waitFor(() => screen.getByText('Arrived Item'));

      expect(screen.queryByText('Tracking Information')).not.toBeInTheDocument();
      expect(screen.queryByText('AWB-PARCEL-1')).not.toBeInTheDocument();
      expect(screen.queryByText('Track Package')).not.toBeInTheDocument();
    });

    // A single parcel has no ambiguity, so nothing about that order changes.
    it('keeps the tracking card for a single-parcel order', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...splitOrder,
        shipments: [{ _id: 's1', status: 'shipped', lines: [{ itemId: 'item1', quantity: 1 }] }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Arrived Item'));

      expect(screen.getByText('Tracking Information')).toBeInTheDocument();
      expect(screen.getByText('AWB-PARCEL-1')).toBeInTheDocument();
    });

    /*
      Every order placed before split shipments existed carries no parcels. They must
      render exactly as they always did: order-level tracking, and Review driven by the
      order status — with no per-item chip, which would be invented state.
    */
    it('leaves a legacy parcel-less order completely unchanged', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...splitOrder,
        status: 'delivered',
        shipments: [],
      });
      renderPage();
      await waitFor(() => screen.getByText('Arrived Item'));

      expect(screen.getByText('Tracking Information')).toBeInTheDocument();
      expect(screen.getAllByText('Review')).toHaveLength(2);
      expect(screen.queryByText('On its way')).not.toBeInTheDocument();
      expect(screen.queryByText('Not shipped yet')).not.toBeInTheDocument();
    });

    // A lost parcel's units go back to the to-ship pool — the customer is waiting again.
    it('shows a line whose only parcel was lost as not shipped', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...splitOrder,
        shipments: [
          { _id: 's1', status: 'delivered', deliveredAt: new Date().toISOString(),
            lines: [{ itemId: 'item1', quantity: 1 }] },
          { _id: 's2', status: 'lost', lines: [{ itemId: 'item2', quantity: 1 }] },
        ],
      });
      renderPage();
      await waitFor(() => screen.getByText('Still Coming'));

      expect(screen.getByText('Not shipped yet')).toBeInTheDocument();
      expect(screen.getAllByText('Review')).toHaveLength(1);
    });
  });

  /**
   * Partial cancellation, from the customer's side.
   *
   * The row must STAY with its original quantity and price. The order's totals are
   * never rewritten when a line is cancelled — the refund is the adjustment — so hiding
   * the line would leave the total below unexplainable.
   */
  describe('cancelled lines', () => {
    const partlyCancelled = {
      ...mockOrder,
      status: 'processing',
      items: [
        { ...mockOrder.items[0], _id: 'item1', name: 'Kept Item', quantity: 1,
          product: { _id: 'p1', name: 'Kept Item', price: 100, images: [{ url: 'a.jpg' }] } },
        { ...mockOrder.items[0], _id: 'item2', name: 'Dropped Item', quantity: 2,
          product: { _id: 'p2', name: 'Dropped Item', price: 50, images: [{ url: 'b.jpg' }] } },
      ],
      cancellations: [{
        _id: 'c1',
        lines: [{ itemId: 'item2', quantity: 2 }],
        cancelledAt: '2026-08-20T00:00:00Z',
        refund: { productValuePaise: 8000, amountPaise: 8000, status: 'completed',
          completedAt: '2026-08-21T00:00:00Z' },
      }],
    };

    it('keeps the cancelled line visible and marks it cancelled', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(partlyCancelled);
      renderPage();
      await waitFor(() => screen.getByText('Dropped Item'));

      expect(screen.getByText('Cancelled')).toBeInTheDocument();
    });

    it('states a partial cancellation as a count', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        cancellations: [{ ...partlyCancelled.cancellations[0], lines: [{ itemId: 'item2', quantity: 1 }] }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Dropped Item'));

      expect(screen.getByText('1 of 2 cancelled')).toBeInTheDocument();
    });

    /*
      The refund figure comes from the SERVER's record. It is net of any discount on the
      order, so it is deliberately NOT price × quantity — showing that would promise a
      refund bigger than the one actually arriving.
    */
    it('shows the refund the server recorded, not the line total', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(partlyCancelled);
      renderPage();
      await waitFor(() => screen.getByText('Cancelled Items'));

      // ₹80.00 refunded — NOT the ₹100 list value of 2 × ₹50.
      expect(screen.getByText(/₹80 refunded/)).toBeInTheDocument();
    });

    /*
      Never promise money that is not coming. `productValuePaise` is computed for EVERY
      cancellation, including one on an order that was never paid — so falling back to
      it and treating anything non-completed as "on its way" told the customer a refund
      was coming for money we never took, and said the same after the gateway had
      REJECTED it.
    */
    it('promises nothing on a cancellation with no refund due', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        status: 'awaiting_payment',
        cancellations: [{
          ...partlyCancelled.cancellations[0],
          refund: { productValuePaise: 8000, amountPaise: 0, status: 'not_applicable' },
        }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Cancelled Items'));

      expect(screen.queryByText(/refund on its way/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/settle within/i)).not.toBeInTheDocument();
    });

    it('says plainly when a refund FAILED, rather than "on its way"', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        cancellations: [{
          ...partlyCancelled.cancellations[0],
          refund: { productValuePaise: 8000, amountPaise: 8000, status: 'failed' },
        }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Cancelled Items'));

      expect(screen.queryByText(/refund on its way/i)).not.toBeInTheDocument();
      expect(screen.getByText(/refund failed/i)).toBeInTheDocument();
    });

    it('says a refund is on its way only once it has been sent (processing)', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        cancellations: [{
          ...partlyCancelled.cancellations[0],
          refund: { productValuePaise: 8000, amountPaise: 8000, status: 'processing' },
        }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Cancelled Items'));

      expect(screen.getByText(/₹80 refund on its way/)).toBeInTheDocument();
    });

    // Approved but not sent (or Razorpay refused and nobody retried): nothing is moving yet.
    it('does not claim a refund is on its way while it is still pending', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        cancellations: [{
          ...partlyCancelled.cancellations[0],
          refund: { productValuePaise: 8000, amountPaise: 0, status: 'pending' },
        }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Cancelled Items'));

      expect(screen.getByTestId('faq-order')).toBeInTheDocument();
      expect(screen.queryByText(/refund on its way/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/refunded/i)).not.toBeInTheDocument();
      expect(screen.getByText(/₹80 refund being arranged/)).toBeInTheDocument();
    });

    // "Not shipped yet" beside "Cancelled" reads as though something is still coming.
    it('does not show a fulfilment chip on a wholly cancelled line', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled,
        shipments: [{ _id: 's1', status: 'shipped', lines: [{ itemId: 'item1', quantity: 1 }] }],
      });
      renderPage();
      await waitFor(() => screen.getByText('Dropped Item'));

      expect(screen.queryByText('Not shipped yet')).not.toBeInTheDocument();
      expect(screen.getByText('On its way')).toBeInTheDocument();
    });

    // Every order placed before partial cancellation existed carries none.
    it('shows nothing at all on an order with no cancellations', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue({
        ...partlyCancelled, cancellations: [],
      });
      renderPage();
      await waitFor(() => screen.getByText('Kept Item'));

      expect(screen.queryByText('Cancelled Items')).not.toBeInTheDocument();
      expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
    });
  });

  /*
    Returns: the button follows the LONGER window (7 days, a fault on our side), an
    order can carry several returns, and units already on their way back are not offered
    again. The tracker lists every return with its own progress.
  */
  describe('returns', () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
    const deliveredOrder = (days: number, extra = {}) => ({
      ...mockOrder,
      quantity: undefined,
      items: [{ ...mockOrder.items[0], quantity: 2 }],
      fulfillmentMetrics: { deliveredAt: daysAgo(days) },
      ...extra,
    });
    const aReturn = (over: Record<string, unknown> = {}) => ({
      _id: 'aaaaaaaabbbbbbbb',
      status: 'pending',
      createdAt: daysAgo(1),
      rejectionReason: null,
      items: [{ orderItemId: 'item1', product: { _id: 'p1', name: 'Product 1' }, quantity: 1, reason: 'transit_damage', fault: 'ours' }],
      courier: null,
      pickupMode: null,
      inspection: null,
      refund: { status: 'pending', finalAmount: null, method: 'original_payment' },
      ...over,
    });

    it('offers Return six days after delivery (inside the 7-day window)', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(deliveredOrder(6));
      renderPage();
      expect(await screen.findByRole('button', { name: /^Return$/ })).toBeInTheDocument();
      expect(mockApiGet).toHaveBeenCalledWith('/returns/my-returns?orderId=12345678');
    });

    it('does not offer Return eight days after delivery', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(deliveredOrder(8));
      renderPage();
      await screen.findByText('Product 1', { selector: '*' }).catch(() => null);
      await waitFor(() => expect(mockApiGet).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: /^Return$/ })).not.toBeInTheDocument();
    });

    it('still offers Return for the unit left when one of two is already coming back', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(
        deliveredOrder(2, { returnRequest: { status: 'pending', requestedAt: daysAgo(1) } }),
      );
      mockApiGet.mockResolvedValue({ success: true, requests: [aReturn()] });
      renderPage();
      // The legacy single-return gate no longer hides the button.
      expect(await screen.findByRole('button', { name: /^Return$/ })).toBeInTheDocument();
    });

    it('hides Return once every unit is in a return, and lists the returns', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(deliveredOrder(2));
      mockApiGet.mockResolvedValue({
        success: true,
        requests: [aReturn(), aReturn({ _id: 'ccccccccdddddddd', status: 'refunded', refund: { status: 'completed', finalAmount: 150, method: 'original_payment' } })],
      });
      renderPage();
      expect(await screen.findByText('Returns (2)')).toBeInTheDocument();
      expect(screen.getByText('Refund:', { exact: false })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Return$/ })).not.toBeInTheDocument();
    });

    it('a rejected return frees its units again', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(deliveredOrder(2));
      mockApiGet.mockResolvedValue({
        success: true,
        requests: [aReturn({ status: 'rejected', rejectionReason: 'Item was used', items: [{ orderItemId: 'item1', product: { _id: 'p1', name: 'Product 1' }, quantity: 2, reason: 'changed_mind', fault: 'customer' }] })],
      });
      renderPage();
      expect(await screen.findByText('Why: Item was used')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Return$/ })).toBeInTheDocument();
    });

    it('never offers an installation line, and does not count it as left out', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(deliveredOrder(2, {
        items: [
          { ...mockOrder.items[0], quantity: 1 },
          { _id: 'fit1', product: null, custom: true, name: 'Installation', price: 1000, quantity: 1 },
        ],
        payment: { paymentMethod: 'razorpay', status: 'completed', fullRefundOnly: true, emiPlanLabel: 'Debit Card EMI' },
      }));
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /^Return$/ }));
      const props = mockReturnModalProps.mock.calls.at(-1)[0] as { items: { _id: string }[]; excludedCount: number };
      expect(props.items.map((i) => i._id)).toEqual(['item1']);
      // On a debit-card EMI order a non-zero count sends the customer to support instead.
      expect(props.excludedCount).toBe(0);
    });

    it('falls back to the old summary card when the returns list cannot load', async () => {
      (orderService.getOrderById as jest.Mock).mockResolvedValue(
        deliveredOrder(20, { returnRequest: { status: 'approved', requestedAt: daysAgo(10) } }),
      );
      mockApiGet.mockRejectedValue(new Error('down'));
      renderPage();
      expect(await screen.findByText('Return Request')).toBeInTheDocument();
    });
  });
});
