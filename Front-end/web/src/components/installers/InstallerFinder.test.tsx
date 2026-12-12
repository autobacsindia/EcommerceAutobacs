import { render, screen, fireEvent, within } from '@testing-library/react';
import InstallerFinder from './InstallerFinder';
import type { InstallerSummary } from '@/lib/installers';

// Leaflet is not under test here; the map is lazy-loaded and receives props.
jest.mock('next/dynamic', () => () => function MapStub(props: { installers: InstallerSummary[]; userLocation: unknown }) {
  return <div data-testid="map" data-count={props.installers.length} data-me={props.userLocation ? 'yes' : 'no'} />;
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

afterEach(() => { delete (navigator as unknown as { geolocation?: unknown }).geolocation; });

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
  const box = screen.getByRole('searchbox');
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
  expect(screen.getByRole('status')).toHaveTextContent(/Location is blocked/);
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
