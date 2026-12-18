import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import InstallerFinder from './InstallerFinder';
import type { InstallerSummary } from '@/lib/installers';

// Leaflet is not under test here; the map is lazy-loaded and receives props.
jest.mock('next/dynamic', () => () => function MapStub(props: { installers: InstallerSummary[]; userLocation: unknown; area?: { lat: number; lng: number } | null }) {
  return <div data-testid="map" data-count={props.installers.length} data-me={props.userLocation ? 'yes' : 'no'} data-area={props.area ? `${props.area.lat},${props.area.lng}` : ''} />;
});

const mk = (slug: string, over: Partial<InstallerSummary> = {}): InstallerSummary => ({
  _id: slug, slug, name: `${slug} Fitters`, address: '1 Road', city: 'Kochi', state: 'Kerala', pincode: '682016',
  lat: 9.98, lng: 76.3, phone: '+919847012345', whatsapp: '+919847012345',
  directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${slug}`, mapsUrl: 'https://maps.app.goo.gl/x', ...over,
});
const LIST = [
  mk('kochi'),
  mk('tvm', { city: 'Thiruvananthapuram', pincode: '695001', lat: 8.52, lng: 76.94 }),
  mk('blr', { city: 'Bengaluru', state: 'Karnataka', pincode: '560001', lat: 12.97, lng: 77.59, whatsapp: '' }),
];
const WA = 'https://wa.me/91000?text=hi';

const cards = () => within(screen.getByRole('list', { name: 'Installers' })).queryAllByRole('listitem');

afterEach(() => {
  delete (navigator as unknown as { geolocation?: unknown }).geolocation;
  (global as unknown as { fetch?: unknown }).fetch = undefined;
});

const enterArea = (text: string) => {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Enter area' }), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Go' }));
};
const mockFetch = (status: number, body: unknown) => {
  const fn = jest.fn().mockResolvedValue({ ok: status < 300, status, json: async () => body });
  (global as unknown as { fetch: unknown }).fetch = fn;
  return fn;
};

it('lists every installer with directions, call, WhatsApp and details links', () => {
  render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
  expect(cards()).toHaveLength(3);
  const kochi = cards()[0];
  expect(within(kochi).getByRole('link', { name: 'Directions' })).toHaveAttribute('href', LIST[0].directionsUrl);
  expect(within(kochi).getByRole('link', { name: /Call kochi Fitters/ })).toHaveAttribute('href', 'tel:+919847012345');
  expect(within(kochi).getByRole('link', { name: 'Details' })).toHaveAttribute('href', '/installers/kochi');
  expect(within(cards()[2]).queryByRole('link', { name: 'WhatsApp' })).toBeNull();
  expect(screen.getByTestId('map')).toHaveAttribute('data-count', '3');
});

it('filters by state, then city, and the map follows', () => {
  render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'State' }), { target: { value: 'Kerala' } });
  expect(cards()).toHaveLength(2);
  fireEvent.change(screen.getByRole('combobox', { name: 'City' }), { target: { value: 'Kochi' } });
  expect(cards()).toHaveLength(1);
  expect(screen.getByTestId('map')).toHaveAttribute('data-count', '1');
});

it('searches by pincode and offers a way back when nothing matches', () => {
  render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
  const box = screen.getByRole('searchbox', { name: /Search by name/ });
  fireEvent.change(box, { target: { value: '560' } });
  expect(cards()).toHaveLength(1);
  fireEvent.change(box, { target: { value: '999999' } });
  expect(screen.getByText(/No installer matches yet/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(cards()).toHaveLength(3);
});

it('asks for location only on tap, then sorts nearest first with distances', () => {
  const getCurrentPosition = jest.fn((ok: PositionCallback) => ok({ coords: { latitude: 8.5, longitude: 76.9 } } as GeolocationPosition));
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
  render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
  expect(getCurrentPosition).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Near me' }));
  expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  expect(cards()[0]).toHaveTextContent('tvm Fitters');
  expect(cards()[0]).toHaveTextContent(/km/);
  expect(screen.getByTestId('map')).toHaveAttribute('data-me', 'yes');
});

it('explains a blocked location and keeps the list usable', () => {
  const err = { code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError;
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail(err) }, configurable: true });
  render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
  fireEvent.click(screen.getByRole('button', { name: 'Near me' }));
  expect(screen.getByText(/Location is blocked/)).toBeInTheDocument();
  expect(cards()).toHaveLength(3);
});

it('still shows the map of India (no pins) before any installer exists', () => {
  render(<InstallerFinder installers={[]} supportWhatsappHref={WA} />);
  expect(screen.getByTestId('map')).toHaveAttribute('data-count', '0');
});

it('shows a friendly empty state (with WhatsApp) before any installer exists', () => {
  render(<InstallerFinder installers={[]} supportWhatsappHref={WA} />);
  expect(screen.getByText('Installers are being added')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ask on WhatsApp' })).toHaveAttribute('href', WA);
});

describe('Enter area', () => {
  it('zooms to a city we have installers in without asking the server, nearest first', () => {
    const fetchSpy = mockFetch(200, {});
    render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
    enterArea('thiruvananthapuram');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('map').getAttribute('data-area')).toMatch(/^8\.52,76\.94/);
    expect(cards()).toHaveLength(3);
    expect(cards()[0]).toHaveTextContent('tvm Fitters');
    expect(screen.getByText(/Nearest to Thiruvananthapuram first/)).toBeInTheDocument();
  });

  it('looks up any other area on the server and zooms there', async () => {
    const fetchSpy = mockFetch(200, { area: { lat: 10.0166, lng: 76.3428, bbox: [9.99, 76.32, 10.03, 76.36], label: 'Kakkanad' } });
    render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
    enterArea('Kakkanad');
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/installers/area?q=Kakkanad', expect.anything());
    expect(await screen.findByText(/Nearest to Kakkanad first/)).toBeInTheDocument();
    expect(screen.getByTestId('map')).toHaveAttribute('data-area', '10.0166,76.3428');
    expect(cards()[0]).toHaveTextContent('kochi Fitters');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('map')).toHaveAttribute('data-area', '');
    expect(screen.getByRole('searchbox', { name: 'Enter area' })).toHaveValue('');
  });

  it('says so when the area is not found, and keeps the map where it was', async () => {
    mockFetch(404, { success: false });
    render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
    enterArea('Zzyzx');
    expect(await screen.findByText(/Couldn’t find “Zzyzx”/)).toBeInTheDocument();
    expect(screen.getByTestId('map')).toHaveAttribute('data-area', '');
  });

  it('works before any installer exists, too', async () => {
    mockFetch(200, { area: { lat: 10.0166, lng: 76.3428, bbox: null, label: 'Kakkanad' } });
    render(<InstallerFinder installers={[]} supportWhatsappHref={WA} />);
    enterArea('Kakkanad');
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-area', '10.0166,76.3428'));
  });

  it('needs at least two letters', () => {
    render(<InstallerFinder installers={LIST} supportWhatsappHref={WA} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Enter area' }), { target: { value: 'k' } });
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
  });
});
