/**
 * The installer editor's form ⇄ payload (lib/installerForm.ts, a port of RV
 * web's lib/installerForm.ts) and the list path (api/ops.ts).
 */
import { opsPaths } from '../src/api/ops';
import {
  applyFoundPlace, emptyInstallerForm, fieldErrorsOf, formFromInstaller, formPoint, installerProblem, isTime, latLngFromMapsLink,
  mapsLinkFor, payloadFromForm, type FoundPlace,
} from '../src/lib/installerForm';
import { ApiError } from '../src/api/http';

describe('form ⇄ payload', () => {
  test('a new form: Monday–Saturday open 09:30–19:00, Sunday closed, shown on the website', () => {
    const f = emptyInstallerForm();
    expect(f.isActive).toBe(true);
    expect(f.hours.Sunday.open).toBe(false);
    expect(payloadFromForm({ ...f, name: 'X' }).openingHours).toHaveLength(6);
  });

  test('round-trips a stored installer (+91 numbers back to what staff typed, lists to commas)', () => {
    const f = formFromInstaller({
      name: 'Kakkanad Car Care', slug: 'kcc', phone: '+919847012345', whatsapp: '+919847000000', lat: 10.01, lng: 76.34,
      services: ['Screens', 'Lights'], brands: ['Autobacs'], photos: [{ url: 'https://x/a.jpg' }],
      openingHours: [{ day: 'Monday', opens: '10:00', closes: '18:00' }], isActive: false, seo: { title: 'kept on the server' },
    });
    expect(f).toMatchObject({ phone: '9847012345', whatsapp: '9847000000', services: 'Screens, Lights', lat: '10.01', isActive: false });
    expect(f.photos).toEqual([{ url: 'https://x/a.jpg', alt: '' }]);
    expect(f.hours.Monday).toEqual({ open: true, opens: '10:00', closes: '18:00' });
    expect(f.hours.Tuesday.open).toBe(false);
    const body = payloadFromForm(f);
    expect(body).not.toHaveProperty('seo');
    expect(body.openingHours).toEqual([{ day: 'Monday', opens: '10:00', closes: '18:00' }]);
    expect(body.slug).toBe('kcc');
    expect(payloadFromForm({ ...f, slug: '  ' })).not.toHaveProperty('slug');
  });
});

describe('the pin', () => {
  test('reads coordinates from Google Maps links and plain "lat, lng"', () => {
    expect(latLngFromMapsLink('https://www.google.com/maps/place/X/@9.98,76.29,17z/data=!3d9.9816!4d76.2999')).toEqual({ lat: 9.9816, lng: 76.2999 });
    expect(latLngFromMapsLink('https://maps.google.com/?q=9.98,76.29')).toEqual({ lat: 9.98, lng: 76.29 });
    expect(latLngFromMapsLink('9.98, 76.29')).toEqual({ lat: 9.98, lng: 76.29 });
    expect(latLngFromMapsLink('https://maps.app.goo.gl/abc')).toBeNull();
    expect(latLngFromMapsLink('95, 76')).toBeNull();
  });

  test('a lookup fills the pin and address but never overwrites a typed name', () => {
    const p: FoundPlace = { lat: 1, lng: 2, name: 'Found Name', address: 'MG Rd', city: 'Kochi', state: 'Kerala', pincode: '682016', googleMapsUrl: 'g', source: 'address' };
    expect(applyFoundPlace(emptyInstallerForm(), p)).toMatchObject({ name: 'Found Name', lat: '1', lng: '2', city: 'Kochi' });
    expect(applyFoundPlace({ ...emptyInstallerForm(), name: 'Mine' }, p).name).toBe('Mine');
  });

  test('formPoint and the maps link', () => {
    expect(formPoint({ lat: '', lng: '76' })).toBeNull();
    expect(formPoint({ lat: 'x', lng: '76' })).toBeNull();
    expect(formPoint({ lat: '9.9', lng: '76.2' })).toEqual({ lat: 9.9, lng: 76.2 });
    expect(mapsLinkFor({ lat: 9.9, lng: 76.2 })).toBe('https://www.google.com/maps/search/?api=1&query=9.9,76.2');
  });
});

describe('what the form refuses', () => {
  const ok = { ...emptyInstallerForm(), name: 'A', lat: '9.9', lng: '76.2' };
  test('name, pin and hours', () => {
    expect(installerProblem({ ...ok, name: ' ' })).toMatch(/business name/);
    expect(installerProblem({ ...ok, lat: '' })).toMatch(/Find the place/);
    expect(installerProblem({ ...ok, hours: { ...ok.hours, Monday: { open: true, opens: '9:30', closes: '19:00' } } })).toMatch(/Monday/);
    // A closed day's hours are not checked.
    expect(installerProblem({ ...ok, hours: { ...ok.hours, Sunday: { open: false, opens: 'x', closes: 'y' } } })).toBe('');
    expect(installerProblem(ok)).toBe('');
    expect(isTime('23:59')).toBe(true);
    expect(isTime('24:00')).toBe(false);
  });

  test('field errors come from the server body', () => {
    expect(fieldErrorsOf(new ApiError('Fix it', 400, undefined, { errors: { name: 'Too short', bad: 1 } }))).toEqual({ name: 'Too short' });
    expect(fieldErrorsOf(new Error('x'))).toEqual({});
    expect(fieldErrorsOf(null)).toEqual({});
  });
});

test('list path: bounded, keyset cursor', () => {
  expect(opsPaths.installers({ status: 'all' })).toBe('/installers/admin?limit=50&status=all');
  expect(opsPaths.installers({ status: 'active', q: ' kochi ', cursor: 'c1' })).toBe('/installers/admin?limit=50&status=active&q=kochi&cursor=c1');
  expect(opsPaths.installer('a/b')).toBe('/installers/admin/a%2Fb');
});
