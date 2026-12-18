/**
 * Place lookup: every Google Maps link shape staff are likely to paste, short-link
 * expansion that never leaves Google, the page fallback that trusts only a place
 * marker (not a default view), address geocoding with its fallbacks, India-only
 * results, and the Nominatim queue cap. No real network: fetch is mocked.
 */
import { jest } from '@jest/globals';
import {
  parseGoogleMapsUrl,
  parseCoordinates,
  coordsFromGooglePage,
  isGoogleHost,
  isShortLink,
  splitPasted,
  guessName,
  fromNominatimAddress,
  fromGoogleComponents,
  expandGoogleLink,
  lookupPlace,
  lookupArea,
  PlaceLookupError,
  MESSAGES,
  _resetThrottle,
} from '../services/placeLookupService.js';

const json = (body, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const redirect = (location, status = 302) => ({ ok: false, status, headers: new Headers({ location }), text: async () => '' });
const page = (html) => ({ ok: true, status: 200, headers: new Headers(), body: null, text: async () => html });

describe('parseGoogleMapsUrl', () => {
  it.each([
    ['place pin beats the view centre', 'https://www.google.com/maps/place/Kakkanad+Car+Care/@10.0159,76.3419,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d10.0161!4d76.3421!16s', { lat: 10.0161, lng: 76.3421 }, 'Kakkanad Car Care'],
    ['view centre only', 'https://www.google.com/maps/@10.0159,76.3419,15z', { lat: 10.0159, lng: 76.3419 }, ''],
    ['?q=lat,lng', 'https://maps.google.com/?q=10.0159,76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
    ['?q=loc:', 'https://maps.google.com/maps?q=loc:10.0159,76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
    ['?ll=', 'https://maps.google.co.in/maps?ll=10.0159,76.3419&z=16', { lat: 10.0159, lng: 76.3419 }, ''],
    ['search api', 'https://www.google.com/maps/search/?api=1&query=10.0159%2C76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
    ['directions', 'https://www.google.com/maps/dir/?api=1&destination=10.0159,76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
    ['/search/lat,+lng', 'https://www.google.com/maps/search/10.0159,+76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
    ['/place/lat,lng', 'https://www.google.com/maps/place/10.0159,76.3419', { lat: 10.0159, lng: 76.3419 }, ''],
  ])('%s', (_label, url, coords, name) => {
    const parsed = parseGoogleMapsUrl(url);
    expect(parsed.coords).toEqual(coords);
    expect(parsed.name).toBe(name);
  });

  it('keeps the text of a link with no coordinates, for geocoding', () => {
    expect(parseGoogleMapsUrl('https://www.google.com/maps?q=Kakkanad+Car+Care,+Seaport-Airport+Rd,+Kochi')).toEqual({
      coords: null, name: 'Kakkanad Car Care', text: 'Kakkanad Car Care, Seaport-Airport Rd, Kochi',
    });
    expect(parseGoogleMapsUrl('https://www.google.com/maps/place/Kakkanad+Car+Care/data=!4m2!3m1!1s0x3b080d:0x1')).toMatchObject({ coords: null, name: 'Kakkanad Car Care' });
  });

  it('ignores a degree-style /place/ segment and uses the @ centre', () => {
    const url = "https://www.google.com/maps/place/10%C2%B000'57.2%22N+76%C2%B020'30.8%22E/@10.0159,76.3419,17z";
    expect(parseGoogleMapsUrl(url)).toEqual({ coords: { lat: 10.0159, lng: 76.3419 }, name: '', text: '' });
  });

  it('rejects 0,0 and out-of-range numbers', () => {
    expect(parseGoogleMapsUrl('https://www.google.com/maps/@0,0,15z').coords).toBeNull();
    expect(parseCoordinates('95, 76')).toBeNull();
    expect(parseCoordinates('not 10, 76')).toBeNull();
  });
});

describe('small helpers', () => {
  it('knows Google hosts, https only, no tricks', () => {
    expect(isGoogleHost('https://maps.app.goo.gl/AbC')).toBe(true);
    expect(isGoogleHost('https://www.google.co.in/maps')).toBe(true);
    expect(isGoogleHost('https://consent.google.com/m?continue=x')).toBe(true);
    expect(isGoogleHost('http://www.google.com/maps')).toBe(false);
    expect(isGoogleHost('https://google.com.evil.example/maps')).toBe(false);
    expect(isGoogleHost('https://evilgoogle.com/maps')).toBe(false);
    expect(isGoogleHost('https://user@www.google.com/maps')).toBe(false);
    expect(isGoogleHost('https://www.google.com:8443/maps')).toBe(false);
    expect(isShortLink('https://goo.gl/maps/xyz')).toBe(true);
    expect(isShortLink('https://goo.gl/other')).toBe(false);
  });

  it('pulls the link out of Google share text', () => {
    expect(splitPasted('Kakkanad Car Care\nhttps://maps.app.goo.gl/AbC123.')).toEqual({ url: 'https://maps.app.goo.gl/AbC123', rest: 'Kakkanad Car Care' });
    expect(splitPasted('  12 MG Road, Kochi  ')).toEqual({ url: '', rest: '12 MG Road, Kochi' });
  });

  it('guesses a shop name only when the first part reads like one', () => {
    expect(guessName('Kakkanad Car Care, Seaport-Airport Rd, Kochi')).toBe('Kakkanad Car Care');
    expect(guessName('12/345, MG Road, Kochi')).toBe('');
    expect(guessName('Building 4, MG Road')).toBe('');
    expect(guessName('Kochi')).toBe('');
  });

  it('maps OpenStreetMap and Google address parts', () => {
    expect(fromNominatimAddress({ town: 'Aluva', state: 'Kerala', postcode: '683 101' }, 'X, Aluva, Kerala, 683101, India'))
      .toEqual({ address: 'X, Aluva, Kerala, 683101', city: 'Aluva', state: 'Kerala', pincode: '683101' });
    expect(fromNominatimAddress({ county: 'Ernakulam', state: 'Kerala' }, 'Somewhere, Kerala, 682030, India').pincode).toBe('682030');
    expect(fromGoogleComponents([
      { long_name: 'Kochi', types: ['locality'] },
      { long_name: 'Kerala', types: ['administrative_area_level_1'] },
      { long_name: '682030', types: ['postal_code'] },
    ], 'Seaport Rd, Kochi, Kerala 682030, India')).toEqual({ address: 'Seaport Rd, Kochi, Kerala 682030', city: 'Kochi', state: 'Kerala', pincode: '682030' });
  });

  it('trusts a page marker, never its default view centre', () => {
    expect(coordsFromGooglePage('<meta content="https://maps.google.com/maps/api/staticmap?center=10.0161%2C76.3421&amp;zoom=15&amp;markers=10.0161%2C76.3421&amp;key=x">'))
      .toEqual({ lat: 10.0161, lng: 76.3421 });
    expect(coordsFromGooglePage('<img src="https://maps.google.com/maps/api/staticmap?markers=color:red%7C10.02%2C76.31">')).toEqual({ lat: 10.02, lng: 76.31 });
    // A ?q= page Google could not place: centre is the city default — no marker, no pin.
    expect(coordsFromGooglePage('staticmap?center=9.9811328%2C76.3232256&amp;zoom=14 APP_INITIALIZATION_STATE=[[[31435.4,76.3232256,9.9811328]')).toBeNull();
  });
});

describe('network lookups', () => {
  let fetchSpy;
  beforeEach(() => {
    _resetThrottle();
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());
  const reverseKochi = json({ display_name: 'Seaport Rd, Kakkanad, Kochi, Kerala, 682030, India', address: { city: 'Kochi', state: 'Kerala', postcode: '682030' } });
  const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 8)}`;

  it('expands a maps.app.goo.gl short link, hop by hop, and reads the pin from the final URL', async () => {
    const short = `https://maps.app.goo.gl/${uniq()}`;
    fetchSpy
      .mockResolvedValueOnce(redirect('https://www.google.com/maps/place/Kakkanad+Car+Care/@10.0159,76.3419,17z/data=!3d10.0161!4d76.3421'))
      .mockResolvedValueOnce(reverseKochi);
    const place = await lookupPlace(`Kakkanad Car Care\n${short}`);
    expect(place).toMatchObject({ lat: 10.0161, lng: 76.3421, name: 'Kakkanad Car Care', city: 'Kochi', pincode: '682030', googleMapsUrl: short, source: 'link' });
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('steps over a Google consent page via its continue link', async () => {
    fetchSpy
      .mockResolvedValueOnce(redirect(`https://consent.google.com/m?continue=${encodeURIComponent('https://www.google.com/maps/@10.0159,76.3419,15z')}`))
      .mockResolvedValueOnce(reverseKochi);
    const place = await lookupPlace(`https://maps.app.goo.gl/${uniq()}`);
    expect(place).toMatchObject({ lat: 10.0159, lng: 76.3419 });
  });

  it('refuses a short link that redirects off Google, and one that loops', async () => {
    fetchSpy.mockResolvedValueOnce(redirect('https://evil.example/maps/@10,76'));
    await expect(expandGoogleLink(`https://maps.app.goo.gl/${uniq()}`)).rejects.toThrow(MESSAGES.linkUnreadable);
    fetchSpy.mockResolvedValue(redirect(`https://maps.app.goo.gl/${uniq()}`));
    await expect(expandGoogleLink(`https://maps.app.goo.gl/${uniq()}`)).rejects.toThrow(MESSAGES.linkUnreadable);
    expect(fetchSpy.mock.calls.every(([url]) => isGoogleHost(url))).toBe(true);
  });

  it('reads the place marker from the page when the final URL has no coordinates', async () => {
    fetchSpy
      .mockResolvedValueOnce(redirect('https://www.google.com/maps/place/Kakkanad+Car+Care/data=!4m2!3m1!1s0x3b:0x1'))
      .mockResolvedValueOnce(page('<meta content="https://maps.google.com/maps/api/staticmap?center=10.0161%2C76.3421&amp;markers=10.0161%2C76.3421">'))
      .mockResolvedValueOnce(reverseKochi);
    expect(await lookupPlace(`https://maps.app.goo.gl/${uniq()}`)).toMatchObject({ lat: 10.0161, lng: 76.3421, name: 'Kakkanad Car Care' });
  });

  it('geocodes the name in the link when neither URL nor page has a pin; says so when that fails too', async () => {
    fetchSpy
      .mockResolvedValueOnce(page('<html>no marker</html>'))
      .mockResolvedValueOnce(json([{ lat: '10.02', lon: '76.31', name: 'Lulu Mall', address: { city: 'Kochi', state: 'Kerala', postcode: '682024' }, display_name: 'Lulu Mall, Kochi, Kerala, 682024, India' }]));
    expect(await lookupPlace(`https://www.google.com/maps?q=Lulu+Mall+Kochi&x=${uniq()}`)).toMatchObject({ lat: 10.02, lng: 76.31, city: 'Kochi', address: 'Lulu Mall Kochi' });

    fetchSpy.mockResolvedValueOnce(page('<html>no marker</html>')).mockResolvedValueOnce(json([]));
    await expect(lookupPlace(`https://www.google.com/maps?q=Nowhere&x=${uniq()}`)).rejects.toThrow(MESSAGES.linkUnreadable);
  });

  it('geocodes a pasted address, retrying without the shop name, then by pincode', async () => {
    const addr = `Tiny Garage ${uniq()}, Back Lane, Kakkanad, Kochi, Kerala 682030`;
    fetchSpy
      .mockResolvedValueOnce(json([])) // full text: not found
      .mockResolvedValueOnce(json([])) // without the shop name: not found
      .mockResolvedValueOnce(json([{ lat: '10.0175', lon: '76.3547', address: { state: 'Kerala', postcode: '682030', suburb: 'Kakkanad' }, display_name: 'Kakkanad, Kerala, 682030, India' }]));
    const place = await lookupPlace(addr);
    expect(place).toMatchObject({ lat: 10.0175, lng: 76.3547, address: addr, pincode: '682030', state: 'Kerala', source: 'address' });
    expect(place.name).toMatch(/^Tiny Garage/);
    expect(String(fetchSpy.mock.calls[2][0])).toContain('q=682030%2C+India');
    expect(fetchSpy.mock.calls.every(([url]) => String(url).includes('countrycodes=in'))).toBe(true);
  });

  it('refuses a place outside India', async () => {
    await expect(lookupPlace('51.5, -0.12')).rejects.toThrow(MESSAGES.outsideIndia);
    fetchSpy.mockResolvedValueOnce(json([{ lat: '51.5', lon: '-0.12', address: {}, display_name: 'London' }]));
    await expect(lookupPlace(`Baker Street ${uniq()}, London`)).rejects.toThrow(MESSAGES.outsideIndia);
  });

  it('turns a network failure into a "try again" message', async () => {
    fetchSpy.mockRejectedValue(new Error('ECONNRESET'));
    const err = await lookupPlace(`Some Street ${uniq()}, Kochi`).catch((e) => e);
    expect(err).toBeInstanceOf(PlaceLookupError);
    expect(err.message).toBe(MESSAGES.unavailable);
    expect(err.status).toBe(422);
  });

  it('a pin from pasted coordinates survives an address lookup that fails', async () => {
    fetchSpy.mockRejectedValue(new Error('down'));
    expect(await lookupPlace('10.0159, 76.3419')).toMatchObject({ lat: 10.0159, lng: 76.3419, city: '' });
  });

  it('an area gives a centre and a south-west-north-east box; too-short queries skip the network', async () => {
    fetchSpy.mockResolvedValueOnce(json([{ lat: '10.0166', lon: '76.3428', name: 'Kakkanad', boundingbox: ['9.99', '10.03', '76.32', '76.36'], address: {}, display_name: 'Kakkanad' }]));
    expect(await lookupArea(`Kakkanad ${uniq()}`)).toMatchObject({ lat: 10.0166, lng: 76.3428, bbox: [9.99, 76.32, 10.03, 76.36], label: 'Kakkanad' });
    expect(await lookupArea('k')).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('does not let a flood queue up: past the cap, callers are told to try again at once', async () => {
    let release;
    fetchSpy.mockImplementation(() => new Promise((r) => { release = () => r(json([])); }));
    const calls = Array.from({ length: 20 }, (_, i) => lookupArea(`Flood ${i} ${uniq()}`).catch((e) => e));
    const settled = await Promise.race([Promise.all(calls.slice(15)), new Promise((r) => setTimeout(() => r('timeout'), 500))]);
    expect(settled).not.toBe('timeout');
    expect(settled.every((e) => e instanceof PlaceLookupError && e.message === MESSAGES.unavailable)).toBe(true);
    release?.();
    _resetThrottle();
  });
});
