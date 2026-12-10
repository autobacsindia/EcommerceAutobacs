import { VEHICLES_INDEX, hasVehiclePath, vehicleLinkHref, vehicleMakePath, vehiclePath } from './vehicleUrl';

describe('vehiclePath — the one builder for vehicle URLs', () => {
  it.each([
    [{ make: 'Toyota', model: 'Hilux' }, 1, '/vehicles/Toyota/Hilux'],
    [{ make: 'Toyota', model: 'Hilux' }, 4, '/vehicles/Toyota/Hilux/page/4'],
    [{ make: ' Land Rover ', model: 'Defender 110' }, 1, '/vehicles/Land%20Rover/Defender%20110'],
    [{ make: 'Mitsubishi', model: 'Pajero SFX / GLX' }, 1, '/vehicles/Mitsubishi/Pajero%20SFX%20%2F%20GLX'],
    [{ make: 'Toyota', model: 'Hilux' }, 0, '/vehicles/Toyota/Hilux'],
  ])('%j page %i → %s', (v, page, to) => {
    expect(vehiclePath(v, page)).toBe(to);
  });

  it.each([null, undefined, {}, { make: 'Toyota' }, { model: 'Hilux' }, { make: ' ', model: 'Hilux' }])(
    '%j has no vehicle URL → the index',
    (v) => {
      expect(hasVehiclePath(v)).toBe(false);
      expect(vehiclePath(v)).toBe(VEHICLES_INDEX);
    },
  );

  it('make pages keep the stored spelling', () => {
    expect(vehicleMakePath('Mercedes-Benz')).toBe('/vehicles/Mercedes-Benz');
    expect(vehicleMakePath('Land Rover')).toBe('/vehicles/Land%20Rover');
  });

  it('a link falls back to /model/<slug> (which redirects) only without make/model', () => {
    expect(vehicleLinkHref({ make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux' })).toBe('/vehicles/Toyota/Hilux');
    expect(vehicleLinkHref({ slug: 'odd slug' })).toBe('/model/odd%20slug');
    expect(vehicleLinkHref(null)).toBe('/vehicles');
  });
});
