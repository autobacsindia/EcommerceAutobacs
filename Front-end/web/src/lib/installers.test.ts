import {
  citiesOf, clusterPoints, distanceKm, filterInstallers, formatKm, formatPhone, formatTime, installerLocalBusiness,
  sortByDistance, statesOf, telHref, weekHours, whatsappHref, type Installer, type InstallerSummary,
} from './installers';
import { areaFromInstallers, fullAddress, placeLine } from './installers';
import { applyFoundPlace, emptyInstallerForm, formFromInstaller, latLngFromMapsLink, payloadFromForm } from './installerForm';

const mk = (over: Partial<InstallerSummary>): InstallerSummary => ({
  _id: over.slug || 'x', name: 'X', slug: 'x', address: '1 Road', city: 'Kochi', state: 'Kerala', pincode: '682016',
  lat: 9.98, lng: 76.3, directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=9.98%2C76.3', mapsUrl: 'https://maps.app.goo.gl/x',
  ...over,
});

const KOCHI = mk({ slug: 'kochi', name: 'Kochi Fitters', services: ['Ambient lighting'] });
const TVM = mk({ slug: 'tvm', name: 'TVM Fitters', city: 'Thiruvananthapuram', pincode: '695001', lat: 8.52, lng: 76.94 });
const BLR = mk({ slug: 'blr', name: 'Blr Fitters', city: 'Bengaluru', state: 'Karnataka', pincode: '560001', lat: 12.97, lng: 77.59 });
const ALL = [KOCHI, TVM, BLR];

describe('distance', () => {
  it('Kochi to Bengaluru is about 360 km as the crow flies', () => {
    expect(distanceKm(KOCHI, BLR)).toBeGreaterThan(340);
    expect(distanceKm(KOCHI, BLR)).toBeLessThan(380);
    expect(distanceKm(KOCHI, KOCHI)).toBe(0);
  });
  it('sorts nearest first', () => {
    expect(sortByDistance(ALL, { lat: 8.5, lng: 76.9 }).map((i) => i.slug)).toEqual(['tvm', 'kochi', 'blr']);
  });
  it('formats km', () => {
    expect(formatKm(3.21)).toBe('3.2 km');
    expect(formatKm(1234.4)).toBe('1,234 km');
    expect(formatKm(NaN)).toBe('');
  });
});

describe('filters', () => {
  it('filters by state and city, any case', () => {
    expect(filterInstallers(ALL, { state: 'kerala' }).map((i) => i.slug)).toEqual(['kochi', 'tvm']);
    expect(filterInstallers(ALL, { state: 'Kerala', city: 'KOCHI' }).map((i) => i.slug)).toEqual(['kochi']);
  });
  it('treats digits as a pincode prefix', () => {
    expect(filterInstallers(ALL, { query: '695' }).map((i) => i.slug)).toEqual(['tvm']);
    expect(filterInstallers(ALL, { query: '560001' }).map((i) => i.slug)).toEqual(['blr']);
  });
  it('matches every word of a text search across name, city and services', () => {
    expect(filterInstallers(ALL, { query: 'kochi lighting' }).map((i) => i.slug)).toEqual(['kochi']);
    expect(filterInstallers(ALL, { query: 'nowhere' })).toEqual([]);
  });
  it('lists states and the cities of a state, A→Z', () => {
    expect(statesOf(ALL)).toEqual(['Karnataka', 'Kerala']);
    expect(citiesOf(ALL, 'Kerala')).toEqual(['Kochi', 'Thiruvananthapuram']);
    expect(citiesOf(ALL)).toEqual(['Bengaluru', 'Kochi', 'Thiruvananthapuram']);
  });
});

describe('links', () => {
  it('builds tel: and wa.me links, or none', () => {
    expect(telHref('+919847012345')).toBe('tel:+919847012345');
    expect(telHref('')).toBeNull();
    expect(whatsappHref('+919847012345', 'Kochi Fitters')).toMatch(/^https:\/\/wa\.me\/919847012345\?text=Hi%20Kochi%20Fitters/);
    expect(whatsappHref(undefined, 'X')).toBeNull();
  });
  it('formats phones and times for people', () => {
    expect(formatPhone('+919847012345')).toBe('+91 98470 12345');
    expect(formatPhone('04842345678')).toBe('04842345678');
    expect(formatTime('09:30')).toBe('9:30 am');
    expect(formatTime('19:00')).toBe('7 pm');
    expect(formatTime('12:00')).toBe('12 pm');
    expect(formatTime('00:15')).toBe('12:15 am');
  });
  it('shows every weekday, closed where unset', () => {
    const w = weekHours([{ day: 'Monday', opens: '09:30', closes: '19:00' }]);
    expect(w).toHaveLength(7);
    expect(w[0]).toEqual({ day: 'Monday', text: '9:30 am – 7 pm' });
    expect(w[6]).toEqual({ day: 'Sunday', text: 'Closed' });
  });
});

describe('clusterPoints', () => {
  it('groups nearby pins at country zoom and splits them when zoomed in', () => {
    const near = mk({ slug: 'kochi2', lat: 10.02, lng: 76.31 });
    const at5 = clusterPoints([KOCHI, near, BLR], 5);
    expect(at5.map((c) => c.items.length).sort()).toEqual([1, 2]);
    const at13 = clusterPoints([KOCHI, near, BLR], 13);
    expect(at13).toHaveLength(3);
  });
  it('places a cluster at the average of its points and keeps every item', () => {
    const near = mk({ slug: 'kochi2', lat: 10.0, lng: 76.32 });
    const [c] = clusterPoints([KOCHI, near], 5);
    expect(c.items).toHaveLength(2);
    expect(c.lat).toBeCloseTo((KOCHI.lat + near.lat) / 2);
    expect(clusterPoints([], 5)).toEqual([]);
  });
});

describe('LocalBusiness JSON-LD', () => {
  const full: Installer = {
    ...KOCHI, phone: '+919847012345', email: 'a@example.com', description: 'Good',
    openingHours: [{ day: 'Monday', opens: '09:30', closes: '19:00' }], photos: [{ url: 'https://img.example.com/a.jpg' }],
  };
  it('carries address, geo, hours and contact — and nothing invented', () => {
    const ld = installerLocalBusiness(full, 'https://autobacsindia.com/installers/kochi');
    expect(ld['@type']).toBe('AutomotiveBusiness');
    expect(ld.address).toMatchObject({ addressLocality: 'Kochi', postalCode: '682016', addressCountry: 'IN' });
    expect(ld.geo).toEqual({ '@type': 'GeoCoordinates', latitude: 9.98, longitude: 76.3 });
    expect(ld.openingHoursSpecification?.[0]).toMatchObject({ dayOfWeek: 'https://schema.org/Monday', opens: '09:30' });
    expect(ld).not.toHaveProperty('aggregateRating');
    expect(ld).not.toHaveProperty('parentOrganization');
  });
  it('omits empty optional fields', () => {
    const ld = installerLocalBusiness({ ...KOCHI } as Installer, 'https://x/installers/kochi');
    expect(ld).not.toHaveProperty('telephone');
    expect(ld).not.toHaveProperty('openingHoursSpecification');
    expect(ld).not.toHaveProperty('image');
  });
});

describe('staff form mapping', () => {
  it('reads coordinates out of Google Maps links', () => {
    expect(latLngFromMapsLink('https://www.google.com/maps/place/X/@9.9816,76.2999,17z/data=!3d9.9817!4d76.3001')).toEqual({ lat: 9.9817, lng: 76.3001 });
    expect(latLngFromMapsLink('https://www.google.com/maps/@9.98,76.29,15z')).toEqual({ lat: 9.98, lng: 76.29 });
    expect(latLngFromMapsLink('https://maps.google.com/?q=9.98,76.29')).toEqual({ lat: 9.98, lng: 76.29 });
    expect(latLngFromMapsLink('9.98, 76.29')).toEqual({ lat: 9.98, lng: 76.29 });
    expect(latLngFromMapsLink('https://maps.app.goo.gl/AbCd')).toBeNull();
    expect(latLngFromMapsLink('200, 300')).toBeNull();
  });
  it('round-trips an installer through the form', () => {
    const stored = {
      name: 'Kochi Fitters', slug: 'kochi-fitters', address: '1 Road', city: 'Kochi', state: 'Kerala', pincode: '682016',
      lat: 9.98, lng: 76.3, phone: '+919847012345', whatsapp: '+919847012345', services: ['A', 'B'], brands: ['Autobacs'],
      openingHours: [{ day: 'Monday', opens: '09:30', closes: '19:00' }], isActive: false,
    };
    const form = formFromInstaller(stored);
    expect(form.phone).toBe('9847012345');
    expect(form.services).toBe('A, B');
    expect(form.hours.Monday.open).toBe(true);
    expect(form.hours.Tuesday.open).toBe(false);
    const payload = payloadFromForm(form);
    expect(payload.openingHours).toEqual([{ day: 'Monday', opens: '09:30', closes: '19:00' }]);
    expect(payload.isActive).toBe(false);
    expect(payload.slug).toBe('kochi-fitters');
  });
  it('a new form opens Monday–Saturday and sends no slug when blank', () => {
    const payload = payloadFromForm(emptyInstallerForm());
    expect(payload.openingHours.map((h) => h.day)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
    expect(payload).not.toHaveProperty('slug');
  });
});

describe('areaFromInstallers', () => {
  const at = (slug: string, city: string, pincode: string, lat: number, lng: number) =>
    ({ _id: slug, slug, name: slug, address: '', city, state: 'Kerala', pincode, lat, lng, directionsUrl: '', mapsUrl: '' });
  const items = [at('a', 'Kochi', '682016', 9.98, 76.3), at('b', 'Kochi', '682030', 10.01, 76.34), at('c', 'Thrissur', '680001', 10.52, 76.21)];

  it('frames every installer in a city we have (any case, extra spaces)', () => {
    const a = areaFromInstallers(items, '  kochi ');
    expect(a?.label).toBe('Kochi');
    expect(a?.bbox?.map((n) => Math.round(n * 100) / 100)).toEqual([9.96, 76.28, 10.03, 76.36]);
  });

  it('matches a pincode exactly, and nothing else', () => {
    expect(areaFromInstallers(items, '680001')).toMatchObject({ lat: 10.52, lng: 76.21 });
    expect(areaFromInstallers(items, 'Kakkanad')).toBeNull();
    expect(areaFromInstallers(items, 'k')).toBeNull();
  });
});

describe('applyFoundPlace', () => {
  const found = { lat: 10.0161, lng: 76.3421, name: 'Kakkanad Car Care', address: 'Seaport Rd, Kakkanad', city: 'Kochi', state: 'Kerala', pincode: '682030', googleMapsUrl: 'https://maps.app.goo.gl/x', source: 'link' as const };

  it('fills a new installer from one paste', () => {
    expect(applyFoundPlace(emptyInstallerForm(), found)).toMatchObject({
      name: 'Kakkanad Car Care', address: 'Seaport Rd, Kakkanad', city: 'Kochi', state: 'Kerala', pincode: '682030',
      lat: '10.0161', lng: '76.3421', googleMapsUrl: 'https://maps.app.goo.gl/x',
    });
  });

  it('keeps a name staff typed, and keeps old parts the lookup did not find', () => {
    const before = { ...emptyInstallerForm(), name: 'Our Name', pincode: '682016', googleMapsUrl: 'https://maps.app.goo.gl/old' };
    const after = applyFoundPlace(before, { ...found, pincode: '', googleMapsUrl: '', source: 'address' });
    expect(after).toMatchObject({ name: 'Our Name', pincode: '682016', googleMapsUrl: 'https://maps.app.goo.gl/old', lat: '10.0161' });
  });
});

describe('fullAddress / placeLine', () => {
  it('does not repeat what a pasted Google address already says', () => {
    expect(fullAddress({ address: 'Lulu Mall, NH 66, Edappally, Kochi, Kerala 682024', city: 'Kochi', state: 'Kerala', pincode: '682024' }))
      .toBe('Lulu Mall, NH 66, Edappally, Kochi, Kerala 682024');
  });
  it('adds the parts the street line lacks, and skips blanks', () => {
    expect(fullAddress({ address: '12 Test Road', city: 'Kochi', state: 'Kerala', pincode: '682016' })).toBe('12 Test Road, Kochi, Kerala 682016');
    expect(fullAddress({ address: '', city: 'Kochi', state: '', pincode: '' })).toBe('Kochi');
    expect(placeLine({ city: '', state: 'Kerala' })).toBe('Kerala');
  });
});
