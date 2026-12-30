import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import TrackOrderPage from './page';
import trackingService from '@/services/trackingService';

const push = jest.fn();
let params = new URLSearchParams('number=AWB1234567890');

jest.mock('next/navigation', () => ({
  useSearchParams: () => params,
  useRouter: () => ({ push }),
}));

jest.mock('@/services/trackingService', () => ({
  __esModule: true,
  default: {
    trackByNumber: jest.fn(),
    validateTrackingNumber: jest.fn(() => ({ valid: true })),
  },
}));

const trackByNumber = trackingService.trackByNumber as jest.Mock;

const response = (over: Record<string, unknown> = {}) => ({
  success: true,
  trackingNumber: 'AWB1234567890',
  carrier: { name: 'Delhivery', code: 'DELHIVERY', trackingUrl: '' },
  currentStatus: 'shipped',
  estimatedDelivery: '2026-11-30T00:00:00.000Z',
  destination: { city: 'Pune', state: 'MH', postalCode: '411001' },
  events: [],
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  params = new URLSearchParams('number=AWB1234567890');
});

// Order AB-6C7818EC: the link in the shipped WhatsApp/email opened an error.
describe('/track — link with a slash in the tracking number', () => {
  it('looks the parcel up straight from the link and keeps the slash escaped', async () => {
    const actual = jest.requireActual('@/services/trackingService').default;
    (trackingService.validateTrackingNumber as jest.Mock).mockImplementationOnce((n: string) => actual.validateTrackingNumber(n));
    params = new URLSearchParams('number=KLPM001%2F524034');
    trackByNumber.mockResolvedValue(response({ trackingNumber: 'KLPM001/524034' }));
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(trackByNumber).toHaveBeenCalledWith('KLPM001/524034');
    expect(push).toHaveBeenCalledWith('/track?number=KLPM001%2F524034', { scroll: false });
  });
});

// Pilot order #C969B00F review: the customer couldn't find the order ID.
describe('/track — order ID', () => {
  it('shows the AB- order ID when the server sends it', async () => {
    trackByNumber.mockResolvedValue(response({ orderNumber: 'AB-C969B00F' }));
    render(<TrackOrderPage />);
    expect(await screen.findByTestId('track-order-id')).toHaveTextContent('Order ID AB-C969B00F');
  });

  it('an older backend without it → no empty label', async () => {
    trackByNumber.mockResolvedValue(response());
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(screen.queryByTestId('track-order-id')).toBeNull();
  });
});

describe('/track — order moment card', () => {
  it('shows the server-chosen picture above the order details and timeline', async () => {
    trackByNumber.mockResolvedValue(response({ moment: { key: 'shipped' } }));
    render(<TrackOrderPage />);

    const card = await screen.findByTestId('order-moment');
    expect(card).toHaveAttribute('data-moment', 'shipped');
    expect(screen.getByTestId('order-moment-title')).toHaveTextContent(/on the road to you/i);
    // Top of the result: before the "Order Details" card.
    const details = screen.getByRole('heading', { name: 'Order Details' });
    expect(card.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a refunded order says refunded without any amount', async () => {
    trackByNumber.mockResolvedValue(response({ currentStatus: 'delivered', moment: { key: 'refunded' } }));
    render(<TrackOrderPage />);

    const card = await screen.findByTestId('order-moment');
    expect(card).toHaveAttribute('data-moment', 'refunded');
    expect(screen.getByTestId('order-moment-body')).toHaveTextContent('We have refunded your payment.');
    // The words, not the drawing (its decorative ₹ coins are aria-hidden).
    expect(card.querySelector('[role="status"]')!.textContent).not.toMatch(/₹|\d{3,}/);
  });

  it('late + parcel with the courier words it as with the courier', async () => {
    trackByNumber.mockResolvedValue(response({ moment: { key: 'late', late: { dueDay: '2026-11-20' } } }));
    render(<TrackOrderPage />);
    expect(await screen.findByTestId('order-moment-body')).toHaveTextContent(/with the courier/i);
  });

  it('no moment from the server → no card, tracking still shows', async () => {
    trackByNumber.mockResolvedValue(response({ moment: null }));
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(screen.queryByTestId('order-moment')).toBeNull();
  });

  it('an older backend without `moment` → no card', async () => {
    trackByNumber.mockResolvedValue(response());
    render(<TrackOrderPage />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Order Details' })).toBeInTheDocument());
    expect(screen.queryByTestId('order-moment')).toBeNull();
  });
});

// Pilot order #C969B00F: the page showed "Invalid Date" and a bare "No tracking events yet".
describe('/track — dates and the empty state', () => {
  it('no estimated date yet → plain words, never "Invalid Date"', async () => {
    trackByNumber.mockResolvedValue(response({ estimatedDelivery: null, destination: {} }));
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(document.body.textContent).not.toMatch(/Invalid Date|undefined/);
    expect(screen.getAllByText('Being confirmed with the courier').length).toBeGreaterThan(0);
    expect(screen.getByText('Waiting for the first courier scan')).toBeInTheDocument();
  });

  it('an unparseable date from an old backend is not printed', async () => {
    trackByNumber.mockResolvedValue(response({ estimatedDelivery: 'garbage', currentStatus: 'processing' }));
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(document.body.textContent).not.toMatch(/Invalid Date/);
    expect(screen.getAllByText('Confirmed once it ships').length).toBeGreaterThan(0);
    expect(screen.getByText('Your order is being prepared')).toBeInTheDocument();
  });

  it('a real date shows in Indian format', async () => {
    trackByNumber.mockResolvedValue(response({ estimatedDelivery: '2026-11-30T00:00:00.000Z' }));
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(screen.getAllByText('30 Nov 2026').length).toBeGreaterThan(0);
  });

  it('events with a bad timestamp render without "Invalid Date"', async () => {
    trackByNumber.mockResolvedValue(response({
      events: [{ timestamp: 'nope', status: 'in_transit', location: 'Kochi Hub', description: 'In transit' }],
    }));
    render(<TrackOrderPage />);
    await screen.findByText('In transit');
    expect(document.body.textContent).not.toMatch(/Invalid Date/);
  });
});

describe('/track — installation', () => {
  it('shows the plain steps the server sends, and nothing without them', async () => {
    trackByNumber.mockResolvedValue(response({ installation: [{ key: 'found', label: 'Installer found', state: 'done' }] }));
    const { unmount } = render(<TrackOrderPage />);
    expect(await screen.findByTestId('installation-steps')).toHaveTextContent('Installer found');
    unmount();
    trackByNumber.mockResolvedValue(response());
    render(<TrackOrderPage />);
    await screen.findByRole('heading', { name: 'Order Details' });
    expect(screen.queryByTestId('installation-steps')).toBeNull();
  });
});
