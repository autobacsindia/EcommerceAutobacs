/**
 * The state → district → town list, and the one way from it to words a customer reads.
 *
 * What must hold:
 *   - every state and union territory, every district, and towns in each;
 *   - one town once per district, and the same name in two districts kept apart;
 *   - every city the supplier list had before is still there, still reads the same, and can
 *     be reached through its state and district;
 *   - a typed name is a place name or it is refused.
 */
import { STATES, customerCityOf, districtByCode, districtOf, officialPlace } from '../services/locations/indiaPlaces.js';
import { cleanPlaceName, placeKey, soundKey } from '../services/locations/placeName.js';
import { OLD_CITIES } from '../config/india-places/corrections.js';
import { SHIPS_FROM_CITIES, canonicalCity } from '../config/shipsFromCities.js';
import { placeLabel } from '../utils/shipsFrom.js';

const districts = STATES.flatMap((s) => s.districts.map((d) => districtByCode(d.code)));
const find = (state, district) => {
  const s = STATES.find((x) => x.name === state);
  return districtByCode(s?.districts.find((d) => d.name === district)?.code);
};

describe('the list', () => {
  test('36 states and union territories, 790 districts, no empty one', () => {
    expect(STATES).toHaveLength(36);
    expect(districts).toHaveLength(790);
    expect(new Set(districts.map((d) => d.code)).size).toBe(790);
    expect(districts.filter((d) => !d.places.length)).toEqual([]);
    expect(districts.reduce((n, d) => n + d.places.length, 0)).toBeGreaterThan(9500);
    // A district is sent whole, so it must stay small.
    expect(Math.max(...districts.map((d) => d.places.length))).toBeLessThan(150);
  });

  test('all 14 Kerala districts, with their towns', () => {
    expect(STATES.find((s) => s.name === 'Kerala').districts.map((d) => d.name)).toEqual([
      'Alappuzha', 'Ernakulam', 'Idukki', 'Kannur', 'Kasaragod', 'Kollam', 'Kottayam', 'Kozhikode', 'Malappuram', 'Palakkad',
      'Pathanamthitta', 'Thiruvananthapuram', 'Thrissur', 'Wayanad',
    ]);
    for (const [district, towns] of Object.entries({
      Pathanamthitta: ['Pathanamthitta', 'Adoor', 'Thiruvalla', 'Pandalam', 'Ranni', 'Konni', 'Kozhencherry'],
      Wayanad: ['Kalpetta', 'Mananthavady', 'Sulthan Bathery', 'Meppadi'],
      Ernakulam: ['Kochi', 'Aluva', 'Perumbavoor', 'Angamaly'],
      Kannur: ['Kannur', 'Thalassery', 'Taliparamba'],
      Kozhikode: ['Kozhikode', 'Calicut', 'Vatakara'],
    })) towns.forEach((t) => expect([t, officialPlace(find('Kerala', district), t)?.name]).toEqual([t, expect.any(String)]));
  });

  test('one town once in a district, in any spelling', () => {
    for (const d of districts) {
      const sounds = d.places.map((p) => soundKey(p.name));
      expect([d.name, sounds.length]).toEqual([d.name, new Set(sounds).size]);
    }
    for (const s of STATES) expect(new Set(s.districts.map((d) => placeKey(d.name))).size).toBe(s.districts.length);
  });

  test('names people can read: no office words, numbers or brackets', () => {
    const odd = districts.flatMap((d) => d.places.map((p) => p.name)).filter((n) => !/^[A-Za-z][A-Za-z .'&-]*$/.test(n) || /municipal|council|corporation|panchayat|\bcircle\b/i.test(n));
    expect(odd).toEqual([]);
  });

  test('the same name in two districts stays two places, and a district belongs to its state only', () => {
    expect(find('Himachal Pradesh', 'Bilaspur').code).not.toBe(find('Chhattisgarh', 'Bilaspur').code);
    const withRamnagar = districts.filter((d) => d.places.some((p) => p.name === 'Ramnagar'));
    expect(withRamnagar.length).toBeGreaterThan(2);
    const kerala = STATES.find((s) => s.name === 'Kerala');
    expect(districtOf(kerala.code, find('Kerala', 'Wayanad').code).name).toBe('Wayanad');
    expect(districtOf(kerala.code, find('Goa', 'North Goa').code)).toBeNull();
    expect(districtOf(undefined, undefined)).toBeNull();
  });
});

describe('what customers read', () => {
  test('a town of the old list reads as itself; any other town reads as its district', () => {
    expect(customerCityOf(find('Kerala', 'Pathanamthitta'), 'Adoor')).toBe('Pathanamthitta');
    expect(customerCityOf(find('Kerala', 'Ernakulam'), 'Aluva')).toBe('Kochi');
    expect(customerCityOf(find('Maharashtra', 'Thane'), 'Bhiwandi')).toBe('Bhiwandi');
    expect(customerCityOf(find('Delhi', 'Central'), 'Karol Bagh')).toBe('Delhi');
    // A tehsil called Kota in Chhattisgarh is not Kota, Rajasthan.
    expect(customerCityOf(find('Chhattisgarh', 'Bilaspur'), 'Kota')).toBe('Bilaspur');
  });

  test('a name nobody checked never comes out, only the district', () => {
    expect(customerCityOf(find('Kerala', 'Wayanad'), 'Sharma Traders')).toBe('Wayanad');
  });

  test('every district gives a city of the fixed list, in words', () => {
    for (const d of districts) {
      const city = customerCityOf(d);
      expect([d.name, canonicalCity(city)]).toEqual([d.name, city]);
      expect(placeLabel({ own: false, city })).toBe(`Partner warehouse, ${city}`);
      expect(city).toMatch(/^[A-Za-z][A-Za-z0-9 -]+$/);
    }
    for (const bad of ['Central', 'NTR', 'North East', 'New Delhi District']) expect(SHIPS_FROM_CITIES).not.toContain(bad);
  });

  test('the old cities and older names read exactly as before, and are found in their district', () => {
    expect(Object.keys(OLD_CITIES)).toHaveLength(124); // and 'Goa', a state
    for (const [city, [state, district]] of Object.entries(OLD_CITIES)) {
      expect(canonicalCity(city)).toBe(city);
      const d = find(state, district);
      expect([city, officialPlace(d, city)?.name]).toEqual([city, city]);
      expect(customerCityOf(d, city)).toBe(city);
    }
    expect(canonicalCity('Goa')).toBe('Goa');
    for (const [old, now] of [['ernakulam', 'Kochi'], ['Calicut', 'Kozhikode'], ['trivandrum', 'Thiruvananthapuram'], ['new delhi', 'Delhi'], ['bangalore', 'Bengaluru']]) {
      expect(canonicalCity(old)).toBe(now);
    }
    expect(canonicalCity('Pathanamthitta')).toBe('Pathanamthitta');
    expect(canonicalCity('Sharma Traders, Delhi')).toBe('');
    expect(new Set(SHIPS_FROM_CITIES).size).toBe(SHIPS_FROM_CITIES.length);
  });
});

describe('a typed place name', () => {
  test.each([['kakkanad', 'Kakkanad'], ['  Kashmere   gate ', 'Kashmere Gate'], ['N. PARAVUR', 'N. Paravur'], ["Cooper's Camp", "Cooper's Camp"]])('%s is accepted', (typed, name) => {
    expect(cleanPlaceName(typed)).toEqual({ name });
  });
  test.each([
    '', 'K', 'Kakkanad 682030', '9876543210', 'Sharma Traders', 'Gupta Motors', 'Rao Auto Parts', 'Near Lulu', '12 MG Road', 'Shop No Four', 'ABC Pvt Ltd',
    'Kakkanad, Kochi', 'a@b.com', '<b>Kochi</b>', 'https://x.in', 'കാക്കനാട്', 'One Two Three Four Five', 'K'.repeat(41), { $ne: 1 }, null,
  ])('%p is refused, in words', (typed) => {
    expect(cleanPlaceName(typed)).toEqual({ problem: expect.any(String) });
  });
});
