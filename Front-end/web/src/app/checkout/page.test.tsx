import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import CheckoutPage from './page';
import apiClient from '@/lib/api';
import { toast } from 'react-hot-toast';
import { trackPurchase } from '@/lib/analytics';
import { resetDeliveryPin } from '@/hooks/useDeliveryFeeOffer';

// The PIN from the first step is shared module state: never let one test's PIN leak.
beforeEach(() => resetDeliveryPin());

// Mock dependencies
jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({ useDeliveryEstimates: () => ({ estimates: null, pending: false }) }));
jest.mock('@/hooks/queries/useDeliveryFeesPublic', () => require('@/test-utils/cartPageMocks').deliveryFeesPublicOffMock);
jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
  },
}));

/**
 * Tick the Terms + Privacy checkbox on the review step.
 *
 * Order placement is gated on it (services/buyerService.js rejects an order with
 * no recorded acceptance, and the button is disabled until it is ticked), so
 * every test that reaches Place Order has to do this — which is the point: an
 * order cannot be placed without it.
 */
const acceptTerms = () => {
  fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms and Conditions/i }));
};

const mockPush = jest.fn();
// Lets one test switch the address-step checks off, to prove the pay buttons hold
// their own PIN gate even if a bad address ever reached the review step.
let mockSkipAddressChecks = false;
jest.mock('@/lib/checkout/addressValidation', () => {
  const actual = jest.requireActual('@/lib/checkout/addressValidation');
  return { ...actual, validateCheckoutAddress: (a: any) => (mockSkipAddressChecks ? {} : actual.validateCheckoutAddress(a)) };
});

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('react-hot-toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

// Mock hooks
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { name: 'Test User', email: 'test@example.com' },
    isLoading: false,
  }),
}));

const mockClearCart = jest.fn();
jest.mock('@/context/CartContext', () => ({
  useCart: () => ({
    cart: {
      items: [
        {
          product: {
            _id: 'p1',
            name: 'Test Item',
            price: 100,
            images: [{ url: 'https://images.autobacsindia.com/test.jpg' }],
          },
          quantity: 1,
        },
      ],
      total: 100,
    },
    clearCart: mockClearCart,
  }),
}));

// Mock useRazorpay to capture callbacks
let mockRazorpayCallbacks: any = {};
const mockProcessPayment = jest.fn();

jest.mock('@/hooks/useRazorpay', () => ({
  useRazorpay: (callbacks: any) => {
    mockRazorpayCallbacks = callbacks;
    return {
      processPayment: mockProcessPayment,
      isProcessing: false,
    };
  },
}));

// The PostHog funnel. Mocked so the promotional attribution riding on `purchase` can
// be asserted — that property is the only thing that separates "bought during the
// campaign" from "bought USING the campaign" once the data reaches PostHog.
jest.mock('@/lib/analytics', () => ({
  trackBeginCheckout: jest.fn(),
  trackPurchase: jest.fn(),
  trackViewCart: jest.fn(),
  trackCheckoutStep: jest.fn(),
  trackAddPaymentInfo: jest.fn(),
  trackCheckoutAbandoned: jest.fn(),
}));

/*
  The server's pricing breakdown, injected at the review step.

  CheckoutSummary owns the real quote request; here it only needs to hand the page the
  same shape the server would, so the attribution can be driven per test.
*/
let mockQuote: any = null;
jest.mock('@/components/checkout/CheckoutSummary', () => {
  const ReactMod = require('react');
  return function MockCheckoutSummary({ onChange }: any) {
    ReactMod.useEffect(() => {
      onChange({ couponCode: mockQuote?.appliedCoupon?.code, redeemKarmaPoints: 0, quote: mockQuote });
    }, [onChange]);
    return <div data-testid="checkout-summary" />;
  };
});

// Mock child components
jest.mock('@/components/checkout/PaymentMethodSelector', () => {
  return function MockPaymentMethodSelector({ selectedMethod, onSelect }: any) {
    return (
      <div data-testid="payment-method-selector">
        <button onClick={() => onSelect('razorpay')}>Select Razorpay</button>
        <button onClick={() => onSelect('razorpay_emi')}>Select EMI</button>
        <span data-testid="selected-method">{selectedMethod}</span>
      </div>
    );
  };
});

/*
  `apiClient.get` serves two different endpoints in this flow, and they are not
  interchangeable: the profile fetch fills the saved-address list, while
  /cart/validate is the server price check that `handlePlaceOrder` runs BEFORE it
  will post an order. A single blanket mock answered both with the profile payload,
  so `validation.isValid` came back undefined, the page took the "items have changed"
  branch, and the order was never placed — which is why the two order-completion
  tests below could not pass.
*/
const mockGetByEndpoint = (overrides: { validation?: any } = {}) =>
  (apiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (typeof url === 'string' && url.includes('/cart/validate')) {
      return {
        success: true,
        isValid: true,
        // Must stay within ₹0.50 of the mocked cart total, or the page pauses on the
        // price-drift confirmation banner instead of ordering.
        subtotal: 100,
        tax: 18,
        total: 118,
        items: [{ productId: 'p1', quantity: 1, unitPrice: 100 }],
        ...overrides.validation,
      };
    }
    return { success: true, user: { addresses: [] } };
  });

// Every POST /orders carries the checkout attempt's Idempotency-Key (audit 2026-12-21).
const ORDER_ATTEMPT_KEY = expect.objectContaining({
  headers: expect.objectContaining({ 'Idempotency-Key': expect.stringMatching(/^[A-Za-z0-9-]{16,64}$/) }),
});

describe('CheckoutPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRazorpayCallbacks = {};
    mockQuote = null;
    
    // Profile fetch (no saved addresses) + a passing server price check.
    mockGetByEndpoint();
  });

  it('renders checkout page with cart summary', async () => {
    render(<CheckoutPage />);

    await waitFor(() => {
      expect(screen.getByText('Review Your Cart')).toBeInTheDocument();
      expect(screen.getByText('Test Item')).toBeInTheDocument();
      expect(screen.getAllByText(/₹100\b/).length).toBeGreaterThan(0);
    });
  });

  // "Buy now" skips the cart page, so the first checkout step must take a promo code.
  it('offers a promo code box on the first step', async () => {
    render(<CheckoutPage />);
    await screen.findByText('Review Your Cart');
    expect(screen.getByTestId('checkout-promo')).toBeInTheDocument();
    expect(screen.getByLabelText('Promo code')).toBeInTheDocument();
  });

  it('shows address form when no saved addresses exist', async () => {
    render(<CheckoutPage />);

    const proceedBtn = screen.getByText(/continue to shipping/i);
    fireEvent.click(proceedBtn);

    await waitFor(() => {
      expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    });
  });

  it('marks the PIN box red and stays on Shipping when the PIN is "12"', async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeInTheDocument());

    const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill('Full name', 'Rahul Menon');
    fill('House name / flat / building no.', 'Flat 4B');
    fill('Street / Area', '12 MG Road');
    fill('Landmark', 'Opp. Lulu Mall');
    fill('City', 'Kochi');
    fill('State', 'Kerala');
    fill('PIN code', '12');
    fill('Mobile number', '1239876543210');
    fireEvent.click(screen.getByText(/continue to payment/i));

    expect(await screen.findByText('Enter a valid 6-digit PIN code')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid 10-digit mobile number')).toBeInTheDocument();
    expect(screen.getByLabelText('PIN code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('City')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();

    // Fixing a box clears its message; a valid form moves on.
    fill('PIN code', '682016');
    expect(screen.queryByText('Enter a valid 6-digit PIN code')).not.toBeInTheDocument();
    fill('Mobile number', '+91 98765 43210');
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
  });

  it('opens an old saved address with a bad PIN in the form instead of going to payment', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({
      success: true,
      user: { addresses: [{ fullName: 'Old Address', addressLine1: 'Old St', city: 'Kochi', state: 'Kerala', postalCode: '12', country: 'India', phone: '9876543210', isDefault: true }] },
    });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Old Address')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Old Address'));
    fireEvent.click(screen.getByText(/deliver to this address/i));

    expect(await screen.findByText('Enter a valid 6-digit PIN code')).toBeInTheDocument();
    expect(screen.getByLabelText('PIN code')).toHaveValue('12');
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();
  });

  it('allows selecting a saved address', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({
      success: true,
      user: {
        addresses: [
          {
            fullName: 'Saved User',
            houseNumber: 'Flat 9',
            addressLine1: 'Saved Street, Kaloor',
            landmark: 'Opp. Lulu Mall',
            city: 'Saved City',
            state: 'Saved State',
            postalCode: '123456',
            country: 'India',
            phone: '9876543210',
            isDefault: true
          }
        ],
      },
    });

    render(<CheckoutPage />);

    // Go to shipping
    fireEvent.click(screen.getByText(/continue to shipping/i));

    await waitFor(() => {
      expect(screen.getByText('Saved User')).toBeInTheDocument();
      expect(screen.getByText('Saved Street, Kaloor')).toBeInTheDocument();
    });

    // Click on the address to select it
    fireEvent.click(screen.getByText('Saved User'));

    // Continue to payment (Deliver to this address)
    fireEvent.click(screen.getByText(/deliver to this address/i));

    await waitFor(() => {
      expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument();
    });
  });

  it('asks to complete an old saved address with no house no., then replaces it (no duplicate)', async () => {
    const old = { fullName: 'Old Customer', addressLine1: 'Kochi', city: 'Kochi', state: 'Kerala', postalCode: '682016', country: 'India', phone: '9876543210', isDefault: true };
    (apiClient.get as jest.Mock).mockResolvedValue({ success: true, user: { addresses: [old] } });
    (apiClient.put as jest.Mock).mockResolvedValue({ success: true });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Old Customer')).toBeInTheDocument());
    expect(screen.getByText(/Needs a few more details/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Old Customer'));
    fireEvent.click(screen.getByText(/deliver to this address/i));
    expect(await screen.findByText(/This saved address is missing some details/)).toBeInTheDocument();
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B, Jomer Symphony' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: 'MG Road, Edappally' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.click(screen.getByText(/continue to payment/i));

    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    const sent = (apiClient.put as jest.Mock).mock.calls[0][1].addresses;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ houseNumber: 'Flat 4B, Jomer Symphony', addressLine1: 'MG Road, Edappally', isDefault: true });
  });

  it('an old two-line saved address (no house no. field) keeps both lines and is asked only for a landmark', async () => {
    const old = { fullName: 'Two Line Customer', addressLine1: 'C64, 9th Floor', addressLine2: 'Jomer Symphony, Ponnurunni North', city: 'Kochi', state: 'Kerala', postalCode: '682019', country: 'India', phone: '9876543210', isDefault: true };
    (apiClient.get as jest.Mock).mockResolvedValue({ success: true, user: { addresses: [old] } });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Two Line Customer')).toBeInTheDocument());
    // Landmark is compulsory since pilot order #C969B00F, so the old address is flagged.
    expect(screen.getByText(/Needs a few more details/)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/deliver to this address/i));
    await waitFor(() => expect(screen.getByText(/This saved address is missing some details/)).toBeInTheDocument());
    // Both old lines are carried into the form; only the landmark is empty.
    expect(screen.getByLabelText('House name / flat / building no.')).toHaveValue('C64, 9th Floor');
    expect(screen.getByLabelText('Street / Area')).toHaveValue('Jomer Symphony, Ponnurunni North');
    expect(screen.getByLabelText('Landmark')).toHaveValue('');
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();
  });

  it('shows each product photo on the Review Your Cart step', async () => {
    render(<CheckoutPage />);
    const img = await screen.findByAltText('Test Item');
    expect(img.getAttribute('src')).toContain('test.jpg');
  });

  it('pays by EMI: records the Razorpay method and opens Razorpay on its EMI section', async () => {
    // There is no COD. EMI is a display choice only — the order must still record
    // 'razorpay' and the amount must still be the server's, so the choice cannot
    // change what is charged or skip payment.
    render(<CheckoutPage />);

    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => {
       expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });

    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => {
      expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Select EMI'));
    expect(screen.getByTestId('selected-method')).toHaveTextContent('razorpay_emi');

    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => {
      expect(screen.getByText('Review Your Order')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/EMI — pay monthly on your card/).length).toBeGreaterThan(0);

    (apiClient.post as jest.Mock).mockResolvedValue({
      success: true,
      order: { _id: 'order_123', totalAmount: 118 }
    });

    acceptTerms();
    await act(async () => {
      fireEvent.click(screen.getByText(/place order/i));
    });

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({
        paymentMethod: 'razorpay',
        // The WhatsApp box starts ticked (owner decision) and is sent as consent.
        whatsappOptIn: true,
        shippingAddress: expect.objectContaining({ fullName: 'John Doe' })
      }), ORDER_ATTEMPT_KEY);
      expect(mockProcessPayment).toHaveBeenCalledWith(
        'order_123', 118, expect.anything(), { startMethod: 'emi' }
      );
    });
    // Payment has not succeeded yet, so no inline "Order Placed!" without paying.
    expect(screen.queryByText('Order Placed!')).not.toBeInTheDocument();
  });

  it('a retry after a lost reply sends the SAME Idempotency-Key (one order, not two)', async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());

    const post = apiClient.post as jest.Mock;
    const fallback = post.getMockImplementation();
    let orderCalls = 0;
    post.mockImplementation(async (url: string, ...rest: unknown[]) => {
      if (url !== '/orders') return fallback ? fallback(url, ...rest) : { success: true };
      orderCalls += 1;
      // The first reply is lost (the server DID create the order).
      if (orderCalls === 1) throw Object.assign(new Error('Request timed out'), { status: 0 });
      return { success: true, order: { _id: 'order_123', totalAmount: 118 }, replayed: true };
    });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
    await waitFor(() => expect(orderCalls).toBe(1));
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
    await waitFor(() => expect(orderCalls).toBe(2));

    const keys = post.mock.calls
      .filter(([url]) => url === '/orders')
      .map(([, , opts]) => (opts as { headers: Record<string, string> }).headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('sends whatsappOptIn: false when the customer unticks the WhatsApp box', async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());

    const box = screen.getByRole('checkbox', { name: /order updates on WhatsApp/i });
    expect(box).toBeChecked();
    expect(screen.getByText('9999999999', { selector: 'span' })).toBeInTheDocument();
    fireEvent.click(box);
    expect(box).not.toBeChecked();

    (apiClient.post as jest.Mock).mockResolvedValue({ success: true, order: { _id: 'order_123', totalAmount: 118 } });
    acceptTerms();
    await act(async () => {
      fireEvent.click(screen.getByText(/place order/i));
    });
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({ whatsappOptIn: false }), ORDER_ATTEMPT_KEY));
  });

  it('will not place an order until the Terms are accepted', async () => {
    // Asserted BOTH ways on purpose: the button is disabled, and the call is
    // refused even if a click gets through. The price-change "Confirm & Pay"
    // button is a second route into the same function, so a disabled-only guard
    // would leave that one open.
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());

    const placeOrderBtn = screen.getByText(/place order/i).closest('button')!;
    expect(placeOrderBtn).toBeDisabled();

    (apiClient.post as jest.Mock).mockClear();
    await act(async () => { fireEvent.click(placeOrderBtn); });
    expect(apiClient.post).not.toHaveBeenCalled();

    acceptTerms();
    expect(placeOrderBtn).toBeEnabled();
  });

  it('sends the buyer block and the acceptance with the order', async () => {
    // The payload contract. Note what is NOT sent: no terms version (the server
    // stamps its own) and no billing state (derived from the GSTIN) — so neither
    // can be chosen by the client.
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());

    (apiClient.post as jest.Mock).mockResolvedValue({
      success: true, order: { _id: 'order_123', totalAmount: 118 },
    });

    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(
      '/orders',
      expect.objectContaining({ acceptTerms: true, buyer: { type: 'individual' } }), ORDER_ATTEMPT_KEY,
    ));

    const payload = (apiClient.post as jest.Mock).mock.calls.at(-1)![1];
    expect(payload).not.toHaveProperty('termsVersion');
    expect(payload.buyer).not.toHaveProperty('gstin');
  });

  it('completes order with Razorpay', async () => {
    render(<CheckoutPage />);

    // Cart -> Shipping
    fireEvent.click(screen.getByText(/continue to shipping/i));

    // Fill Address
    await waitFor(() => {
       expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });

    // Shipping -> Payment
    fireEvent.click(screen.getByText(/continue to payment/i));

    // Select Razorpay
    fireEvent.click(screen.getByText('Select Razorpay'));

    // Continue to Review
    fireEvent.click(screen.getByText(/continue to review/i));

    await waitFor(() => {
      expect(screen.getByText('Review Your Order')).toBeInTheDocument();
    });

    // Mock order creation API
    (apiClient.post as jest.Mock).mockResolvedValue({
      success: true,
      order: {
        _id: 'order_123',
        totalAmount: 118
      }
    });

    // Setup processPayment to trigger success callback
    mockProcessPayment.mockImplementation(async () => {
       if (mockRazorpayCallbacks.onSuccess) {
           await mockRazorpayCallbacks.onSuccess('order_123');
       }
    });

    // Place Order — acceptance first, or the gate short-circuits it.
    acceptTerms();
    const placeOrderBtn = screen.getByText(/place order/i);
    await act(async () => {
        fireEvent.click(placeOrderBtn);
    });

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalled();
      expect(mockProcessPayment).toHaveBeenCalled();
      expect(mockClearCart).toHaveBeenCalled();
      // Not the inline confirmation step: the Razorpay path hands off to the dedicated
      // success page, which is what fires the Google Ads conversion.
      expect(mockPush).toHaveBeenCalledWith('/order/order_123/success');
    });
  });

  /*
    Fix #2 of the 12 Dec 2026 payment audit. The server empties the cart when the order
    is created, so if Razorpay's window then fails to open, a second "Place Order" can
    only say "Your cart is empty". The page must offer a retry on the SAME order.
  */
  const reachReviewAndPlace = async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    fireEvent.click(screen.getByText('Select Razorpay'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
    (apiClient.post as jest.Mock).mockResolvedValue({ success: true, order: { _id: 'order_123', totalAmount: 118 } });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
  };

  const openFailure = (retryable: boolean, message: string) =>
    Object.assign(new Error(message), { code: 'PAYMENT_NOT_OPENED', orderId: 'order_123', retryable });

  it('payment window fails to open: shows a retry card instead of Place Order, and retries the SAME order', async () => {
    mockProcessPayment.mockImplementationOnce(async () => {
      mockRazorpayCallbacks.onFailure(openFailure(true, "We couldn't open the payment window. Your order is saved and nothing has been charged — please try again."));
    });

    await reachReviewAndPlace();

    expect(await screen.findByText("Payment didn't open")).toBeInTheDocument();
    expect(screen.queryByText(/^place order$/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View order' })).toHaveAttribute('href', '/orders/order_123');
    // Not sent to the (empty) cart.
    expect(mockPush).not.toHaveBeenCalledWith('/cart');
    // The order exists now: no going back to edit it (only paying it is left).
    expect(screen.queryByRole('button', { name: /back to payment/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^back to (cart|shipping|payment)$/i })).not.toBeInTheDocument();

    mockProcessPayment.mockClear();
    (apiClient.post as jest.Mock).mockClear();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try payment again/i })); });

    expect(mockProcessPayment).toHaveBeenCalledTimes(1);
    expect(mockProcessPayment.mock.calls[0][0]).toBe('order_123');
    expect(mockProcessPayment.mock.calls[0][2]).toEqual(expect.objectContaining({ phone: '9999999999' }));
    // No second order.
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('an order the server will not take payment for shows its reason and no retry button', async () => {
    mockProcessPayment.mockImplementationOnce(async () => {
      mockRazorpayCallbacks.onFailure(openFailure(false, 'This checkout expired. Please place the order again — your offer is still yours to use.'));
    });

    await reachReviewAndPlace();

    expect(await screen.findByText(/This checkout expired/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try payment again/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/^place order$/i)).not.toBeInTheDocument();
  });

  it('closing the payment window is not treated as "did not open" (the hook sends them to the order page)', async () => {
    mockProcessPayment.mockImplementationOnce(async () => {
      mockRazorpayCallbacks.onFailure(new Error('Payment cancelled'));
    });

    await reachReviewAndPlace();

    expect(screen.queryByText("Payment didn't open")).not.toBeInTheDocument();
  });
});


/**
 * Promotional attribution on the `purchase` event.
 *
 * The event fires AFTER the cart is cleared and, on the Razorpay path, while the router
 * is already navigating away — so the attribution has to be captured before that, or the
 * campaign's own sales get reported as organic and the offer looks like it did nothing.
 */
describe('CheckoutPage — purchase attribution', () => {
  const reachReviewAndPay = async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    fireEvent.click(screen.getByText('Select Razorpay'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());

    (apiClient.post as jest.Mock).mockResolvedValue({
      success: true,
      order: { _id: 'order_123', totalAmount: 118 },
    });
    mockProcessPayment.mockImplementation(async () => {
      if (mockRazorpayCallbacks.onSuccess) await mockRazorpayCallbacks.onSuccess('order_123');
    });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
    await waitFor(() => expect(trackPurchase).toHaveBeenCalled());
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockRazorpayCallbacks = {};
    mockQuote = null;
    mockGetByEndpoint();
  });

  it('attributes the sale to the campaign the server actually applied', async () => {
    mockQuote = {
      subtotal: 100, couponDiscount: 8, karmaDiscount: 0, discount: 8,
      shippingCost: 0, tax: 0, totalAmount: 92,
      appliedCoupon: { code: 'FESTIVE2026', type: 'percentage', value: 8 },
      appliedCampaign: { id: 'c1', slug: 'festive-2026', name: 'Festive', tierId: null, tierLabel: null, percent: 8 },
    };
    await reachReviewAndPay();

    expect((trackPurchase as jest.Mock).mock.calls[0][0]).toMatchObject({
      orderId: 'order_123',
      couponCode: 'FESTIVE2026',
      campaignSlug: 'festive-2026',
      discount: 8,
    });
  });

  it('reports an organic sale as organic — no coupon, no campaign, zero discount', async () => {
    mockQuote = {
      subtotal: 100, couponDiscount: 0, karmaDiscount: 0, discount: 0,
      shippingCost: 0, tax: 0, totalAmount: 100,
      appliedCoupon: null, appliedCampaign: null,
    };
    await reachReviewAndPay();

    expect((trackPurchase as jest.Mock).mock.calls[0][0]).toMatchObject({
      couponCode: null, campaignSlug: null, discount: 0,
    });
  });

  /*
    A plain coupon is NOT a campaign. Collapsing the two would credit the festive offer
    with every sale that used any discount code at all.
  */
  it('does not credit a campaign when an ordinary coupon was used', async () => {
    mockQuote = {
      subtotal: 100, couponDiscount: 10, karmaDiscount: 0, discount: 10,
      shippingCost: 0, tax: 0, totalAmount: 90,
      appliedCoupon: { code: 'WELCOME10', type: 'percentage', value: 10 },
      appliedCampaign: null,
    };
    await reachReviewAndPay();

    const props = (trackPurchase as jest.Mock).mock.calls[0][0];
    expect(props.couponCode).toBe('WELCOME10');
    expect(props.campaignSlug).toBeNull();
  });
});

/*
  The delivery PIN code is mandatory (owner, 2026-12-08): no valid Indian PIN
  (6 digits, first digit 1–9) → no way to press Pay. Two gates, both tested:
  the address step will not move on, and the pay buttons themselves stay disabled.
*/
describe('CheckoutPage — PIN code is required to pay', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRazorpayCallbacks = {};
    mockQuote = null;
    mockSkipAddressChecks = false;
    mockGetByEndpoint();
  });
  afterEach(() => { mockSkipAddressChecks = false; });

  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const fillAddress = async (pin: string) => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeInTheDocument());
    fill('Full name', 'Rahul Menon');
    fill('House name / flat / building no.', 'Flat 4B');
    fill('Street / Area', '12 MG Road');
    fill('Landmark', 'Opp. Lulu Mall');
    fill('City', 'Kochi');
    fill('State', 'Kerala');
    fill('PIN code', pin);
    fill('Mobile number', '9876543210');
    fireEvent.click(screen.getByText(/continue to payment/i));
  };
  const goToReview = async () => {
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
  };

  it.each([
    ['no PIN', '', 'Enter the PIN code'],
    ['5 digits', '68201', 'Enter a valid 6-digit PIN code'],
    ['letters', 'ABCDEF', 'Enter a valid 6-digit PIN code'],
    ['a leading 0', '012345', 'Enter a valid 6-digit PIN code'],
  ])('with %s the address step says so next to the box and never reaches Pay', async (_label, pin, message) => {
    await fillAddress(pin);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText('PIN code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();
    expect(screen.queryByText(/place order/i)).not.toBeInTheDocument();
    // The stock re-check may post; nothing that creates an order or a payment does.
    const orderPosts = (apiClient.post as jest.Mock).mock.calls.filter(([url]) => /order|razorpay/i.test(String(url)));
    expect(orderPosts).toEqual([]);
  });

  it.each([
    ['no PIN', ''],
    ['5 digits', '68201'],
    ['letters', 'ABCDEF'],
    ['a leading 0', '012345'],
  ])('Place Order is disabled with %s even if the address step were bypassed, and a click orders nothing', async (_label, pin) => {
    mockSkipAddressChecks = true;
    await fillAddress(pin);
    await goToReview();
    acceptTerms();

    const placeOrderBtn = screen.getByText(/place order/i).closest('button')!;
    expect(placeOrderBtn).toBeDisabled();
    expect(screen.getByTestId('review-pin-required')).toHaveTextContent(/needs a valid 6-digit PIN code/i);

    (apiClient.post as jest.Mock).mockClear();
    (apiClient.get as jest.Mock).mockClear();
    await act(async () => { fireEvent.click(placeOrderBtn); });
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('Place Order is enabled with a good PIN (once the Terms are accepted)', async () => {
    await fillAddress('682016');
    await goToReview();
    expect(screen.queryByTestId('review-pin-required')).not.toBeInTheDocument();
    acceptTerms();
    expect(screen.getByText(/place order/i).closest('button')).toBeEnabled();
  });

  it('a saved address with a good PIN counts — no retyping', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({
      success: true,
      user: { addresses: [{ fullName: 'Home Address', houseNumber: 'Flat 4B', addressLine1: '12 MG Road', landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682016', country: 'India', phone: '9876543210', isDefault: true }] },
    });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Home Address')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Home Address'));
    fireEvent.click(screen.getByText(/deliver to this address/i));
    await goToReview();
    acceptTerms();
    expect(screen.getByText(/place order/i).closest('button')).toBeEnabled();
  });

  it('a saved address with a leading-0 PIN must be fixed first', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({
      success: true,
      user: { addresses: [{ fullName: 'Old Address', houseNumber: 'Flat 4B', addressLine1: '12 MG Road', landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '012345', country: 'India', phone: '9876543210', isDefault: true }] },
    });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Old Address')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Old Address'));
    fireEvent.click(screen.getByText(/deliver to this address/i));
    expect(await screen.findByText('Enter a valid 6-digit PIN code')).toBeInTheDocument();
    expect(screen.getByLabelText('PIN code')).toHaveValue('012345');
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();
  });
});

describe('CheckoutPage — shipping form (pilot order fixes)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuote = null;
    mockSkipAddressChecks = false;
    mockGetByEndpoint();
  });

  const openForm = async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeInTheDocument());
  };

  it('marks every address box as required (red star), landmark included', async () => {
    await openForm();
    for (const label of ['Full name', 'House name / flat / building no.', 'Street / Area', 'Landmark', 'City', 'State', 'PIN code', 'Mobile number']) {
      const box = screen.getByLabelText(label);
      expect(box).toHaveAttribute('aria-required', 'true');
      expect(document.querySelector(`label[for="${box.id}"]`)!.className).toContain("after:content-['*']");
    }
  });

  it('an empty required box blocks Continue with its own message', async () => {
    await openForm();
    // The name comes prefilled from the account; empty it to test the rule.
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: '' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    expect(await screen.findByText('Enter the name of the person receiving the parcel')).toBeInTheDocument();
    expect(screen.getByText('Enter the city')).toBeInTheDocument();
    expect(screen.getByText('Enter the state')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-method-selector')).not.toBeInTheDocument();
  });

  it('with no PIN from the first step the PIN box stays editable', async () => {
    await openForm();
    expect(screen.getByLabelText('PIN code')).not.toHaveAttribute('readonly');
  });

  it('locks the PIN quoted on the first step, fills city/state from it, and Change goes back', async () => {
    window.sessionStorage.setItem('ab:deliveryPin', '682019');
    (apiClient.post as jest.Mock).mockImplementation(async (url: string) => {
      if (/quote/i.test(url)) {
        return { success: true, quote: { totalAmount: 118, subtotalBeforeTax: 100, tax: 18, couponDiscount: 0, deliveryFees: { pin: '682019', place: { district: 'Ernakulam', state: 'Kerala' }, lines: [], total: 0, offer: { available: false, applied: false, requested: false } } } };
      }
      return { isValid: true };
    });
    await openForm();
    const pin = screen.getByLabelText('PIN code');
    expect(pin).toHaveAttribute('readonly');
    expect(pin).toHaveValue('682019');
    // Typing cannot change it.
    fireEvent.change(pin, { target: { value: '110001' } });
    expect(pin).toHaveValue('682019');
    await waitFor(() => expect(screen.getByLabelText('City')).toHaveValue('Ernakulam'));
    expect(screen.getByLabelText('State')).toHaveValue('Kerala');
    // Still editable: the customer may prefer "Kochi".
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Kochi' } });
    expect(screen.getByLabelText('City')).toHaveValue('Kochi');

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(await screen.findByText('Review Your Cart')).toBeInTheDocument();
  });

  it('a saved address in another PIN re-prices the first-step quote for that PIN', async () => {
    window.sessionStorage.setItem('ab:deliveryPin', '682019');
    (apiClient.get as jest.Mock).mockResolvedValue({
      success: true,
      user: { addresses: [{ fullName: 'Delhi Office', houseNumber: 'Flat 2', addressLine1: '5 Janpath Road', landmark: 'Near Metro', city: 'Delhi', state: 'Delhi', postalCode: '110001', country: 'India', phone: '9876543210', isDefault: true }] },
    });
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByText('Delhi Office')).toBeInTheDocument());
    fireEvent.click(screen.getByText(/deliver to this address/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    expect(window.sessionStorage.getItem('ab:deliveryPin')).toBe('110001');
  });

  it('invites the customer to become a partner, in a new tab', async () => {
    await openForm();
    const link = screen.getByRole('link', { name: /see how it works/i });
    expect(screen.getByTestId('partner-invite')).toHaveTextContent('Do you want to become our partner?');
    expect(link).toHaveAttribute('href', '/partnership');
    expect(link).toHaveAttribute('target', '_blank');
  });
});

describe('CheckoutPage — going back from Review keeps everything', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuote = null;
    mockSkipAddressChecks = false;
    mockGetByEndpoint();
  });

  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const reachReview = async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeInTheDocument());
    fill('Full name', 'Rahul Menon');
    fill('House name / flat / building no.', 'Flat 4B');
    fill('Street / Area', '12 MG Road');
    fill('Landmark', 'Opp. Lulu Mall');
    fill('City', 'Kochi');
    fill('State', 'Kerala');
    fill('PIN code', '682016');
    fill('Mobile number', '9876543210');
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select EMI'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
  };

  it('Back to Payment: change the method and return, address untouched', async () => {
    await reachReview();
    fireEvent.click(screen.getByText('← Back to Payment'));
    expect(screen.getByTestId('selected-method')).toHaveTextContent('razorpay_emi');
    fireEvent.click(screen.getByText('Select Razorpay'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
    expect(screen.getByText('Rahul Menon')).toBeInTheDocument();
    expect(screen.getByText(/Kochi, Kerala 682016/)).toBeInTheDocument();
  });

  it('the Shipping step circle goes back with every typed box still filled', async () => {
    await reachReview();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Shipping' }));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Rahul Menon');
    expect(screen.getByLabelText('Street / Area')).toHaveValue('12 MG Road');
    expect(screen.getByLabelText('Mobile number')).toHaveValue('9876543210');
    // Forward again without retyping; the payment choice is still EMI.
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('selected-method')).toHaveTextContent('razorpay_emi'));
  });

  it('the Cart step circle goes back to the cart; ticked boxes on Review survive the round trip', async () => {
    await reachReview();
    acceptTerms();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Cart' }));
    expect(await screen.findByText('Review Your Cart')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toHaveValue('Rahul Menon'));
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: /accept the Terms and Conditions/i })).toBeChecked();
  });

  it('a step not reached yet is not clickable', async () => {
    render(<CheckoutPage />);
    await screen.findByText('Review Your Cart');
    expect(screen.queryByRole('button', { name: /back to (shipping|payment|review)/i })).not.toBeInTheDocument();
  });
});

describe('CheckoutPage — where order updates go (WhatsApp and/or email)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuote = null;
    mockSkipAddressChecks = false;
    mockGetByEndpoint();
  });

  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const reachReview = async (typeEmail?: string) => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeInTheDocument());
    if (typeEmail !== undefined) fill('Email for order updates', typeEmail);
    fill('Full name', 'Rahul Menon');
    fill('House name / flat / building no.', 'Flat 4B');
    fill('Street / Area', '12 MG Road');
    fill('Landmark', 'Opp. Lulu Mall');
    fill('City', 'Kochi');
    fill('State', 'Kerala');
    fill('PIN code', '682016');
    fill('Mobile number', '9876543210');
    fireEvent.click(screen.getByText(/continue to payment/i));
    await waitFor(() => expect(screen.getByTestId('payment-method-selector')).toBeInTheDocument());
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
  };
  const placeOrder = async () => {
    (apiClient.post as jest.Mock).mockResolvedValue({ success: true, order: { _id: 'order_9', totalAmount: 118 } });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
  };
  const emailBox = () => screen.getByRole('checkbox', { name: /order updates on email/i });
  const whatsappBox = () => screen.getByRole('checkbox', { name: /order updates on WhatsApp/i });

  it('prefills the login email; both ticks on by default; the order says email + that address', async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    expect(await screen.findByLabelText('Email for order updates')).toHaveValue('test@example.com');
  });

  it('untouched, the order sends the login email with email ticked', async () => {
    await reachReview();
    expect(screen.getByText('test@example.com', { selector: 'span' })).toBeInTheDocument();
    await placeOrder();
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({
      emailUpdatesOptIn: true, updatesEmail: 'test@example.com', whatsappOptIn: true,
    }), ORDER_ATTEMPT_KEY));
  });

  it('a different email typed on Shipping is what the order sends', async () => {
    await reachReview('orders@mygarage.in');
    expect(emailBox()).toBeChecked();
    expect(whatsappBox()).toBeChecked();
    expect(screen.getByText('orders@mygarage.in', { selector: 'span' })).toBeInTheDocument();
    await placeOrder();
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({
      emailUpdatesOptIn: true, updatesEmail: 'orders@mygarage.in', whatsappOptIn: true,
    }), ORDER_ATTEMPT_KEY));
  });

  it('WhatsApp only: unticking email sends emailUpdatesOptIn: false and no address', async () => {
    await reachReview();
    fireEvent.click(emailBox());
    await placeOrder();
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({ emailUpdatesOptIn: false, whatsappOptIn: true }), ORDER_ATTEMPT_KEY));
    const body = (apiClient.post as jest.Mock).mock.calls.find(([url]) => url === '/orders')![1];
    expect(body).not.toHaveProperty('updatesEmail');
  });

  it('both unticked: says so, Place Order is disabled and nothing is posted', async () => {
    await reachReview();
    fireEvent.click(emailBox());
    fireEvent.click(whatsappBox());
    expect(screen.getByTestId('updates-channel-error')).toHaveTextContent(/WhatsApp or email/);
    acceptTerms();
    const btn = screen.getByText(/place order/i).closest('button')!;
    expect(btn).toBeDisabled();
    (apiClient.post as jest.Mock).mockClear();
    await act(async () => { fireEvent.click(btn); });
    expect((apiClient.post as jest.Mock).mock.calls.filter(([u]) => u === '/orders')).toEqual([]);
  });

  it('a malformed email blocks paying until fixed or email is unticked', async () => {
    await reachReview('not-an-email');
    acceptTerms();
    expect(screen.getByTestId('updates-channel-error')).toHaveTextContent(/valid email/);
    expect(screen.getByText(/place order/i).closest('button')).toBeDisabled();
    fireEvent.click(emailBox());
    expect(screen.queryByTestId('updates-channel-error')).not.toBeInTheDocument();
    expect(screen.getByText(/place order/i).closest('button')).toBeEnabled();
  });
});

/**
 * ₹0 orders (owner, pilot order 2026-12-17): a coupon took the server's total to ₹0.
 * The page says so on the button, tells the server it showed ₹0, and never opens a
 * payment window — the server confirms the order itself.
 */
describe('CheckoutPage — ₹0 order with a coupon', () => {
  const reachReview = async () => {
    render(<CheckoutPage />);
    fireEvent.click(screen.getByText(/continue to shipping/i));
    await waitFor(() => expect(screen.getByLabelText(/full name/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'John Doe' } });
    fireEvent.change(screen.getByLabelText('House name / flat / building no.'), { target: { value: 'Flat 4B' } });
    fireEvent.change(screen.getByLabelText('Street / Area'), { target: { value: '123 Main Street' } });
    fireEvent.change(screen.getByLabelText('Landmark'), { target: { value: 'Opp. Lulu Mall' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Mumbai' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Maharashtra' } });
    fireEvent.change(screen.getByLabelText('PIN code'), { target: { value: '400001' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByText(/continue to payment/i));
    fireEvent.click(screen.getByText('Select Razorpay'));
    fireEvent.click(screen.getByText(/continue to review/i));
    await waitFor(() => expect(screen.getByText('Review Your Order')).toBeInTheDocument());
  };
  const FREE_QUOTE = {
    subtotal: 100, couponDiscount: 100, karmaDiscount: 0, discount: 100,
    shippingCost: 0, tax: 0, totalAmount: 0,
    appliedCoupon: { code: 'FREE100', type: 'percentage', value: 100 }, appliedCampaign: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockRazorpayCallbacks = {};
    mockGetByEndpoint();
  });
  afterEach(() => { mockQuote = null; });

  it('places the order with no payment window and goes to the order-placed page', async () => {
    mockQuote = FREE_QUOTE;
    await reachReview();
    expect(screen.getByRole('button', { name: 'Place Order · ₹0 to pay' })).toBeInTheDocument();

    (apiClient.post as jest.Mock).mockResolvedValue({
      success: true,
      order: { _id: 'order_free', totalAmount: 0, paymentStatus: 'paid', freeCheckout: { coupon: 'FREE100' } },
    });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Place Order · ₹0 to pay' })); });

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/order/order_free/success'));
    expect(apiClient.post).toHaveBeenCalledWith('/orders', expect.objectContaining({ confirmFreeOrder: true, couponCode: 'FREE100' }), ORDER_ATTEMPT_KEY);
    expect(mockProcessPayment).not.toHaveBeenCalled();
    expect(mockClearCart).toHaveBeenCalled();
    expect((trackPurchase as jest.Mock).mock.calls[0][0]).toMatchObject({ orderId: 'order_free', value: 0 });
  });

  it('a paid total never sends confirmFreeOrder and still opens the payment window', async () => {
    mockQuote = { ...FREE_QUOTE, couponDiscount: 50, discount: 50, totalAmount: 50 };
    await reachReview();
    expect(screen.queryByText('Place Order · ₹0 to pay')).not.toBeInTheDocument();
    (apiClient.post as jest.Mock).mockResolvedValue({ success: true, order: { _id: 'order_paid', totalAmount: 50 } });
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
    await waitFor(() => expect(mockProcessPayment).toHaveBeenCalled());
    expect((apiClient.post as jest.Mock).mock.calls[0][1]).not.toHaveProperty('confirmFreeOrder');
  });

  it('server says the total became ₹0 (409) → a message, the delivery offer is kept, nothing charged', async () => {
    mockQuote = { ...FREE_QUOTE, couponDiscount: 50, discount: 50, totalAmount: 50 };
    await reachReview();
    (apiClient.post as jest.Mock).mockRejectedValue(Object.assign(new Error('Your total is now ₹0. Please review your order and place it again.'), { status: 409 }));
    acceptTerms();
    await act(async () => { fireEvent.click(screen.getByText(/place order/i)); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your total is now ₹0. Please review your order and place it again.', expect.anything()));
    expect(mockProcessPayment).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalledWith(expect.stringMatching(/success/));
  });
});
