/**
 * Installer Finder rules + the map page builder.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toInstaller, fullAddress, filterInstallers, telHref, whatsappHref, formatPhone, formatTime, weekHours, directionsUrlFor,
} from '../rules.ts';
import { mapHtml, scriptJson, LEAFLET_CSS_SRI, LEAFLET_JS_SRI } from '../mapHtml.ts';

const ROW = {
  _id: 'abc', slug: 'demo-installer-kochi-1', name: 'Demo installer — Kochi 1', address: '1 Sample Street',
  city: 'Kochi', state: 'Kerala', pincode: '682016', lat: 9.9816, lng: 76.2999,
  phone: '+919000000001', whatsapp: '+919000000001', services: ['Seat covers', ''], brands: ['Autobacs'],
  photos: [{ url: 'https://res.cloudinary.com/x.jpg', alt: 'Bay' }, { url: 'http://insecure/x.jpg' }],
  openingHours: [{ day: 'Monday', opens: '09:30', closes: '19:00' }, { day: 'Tuesday' }],
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=9.9816%2C76.2999',
  mapsUrl: 'javascript:alert(1)',
};

test('maps an API row and keeps only https links', () => {
  const it = toInstaller(ROW);
  assert.ok(it);
  assert.equal(it.id, 'abc');
  assert.deepEqual(it.services, ['Seat covers']);
  assert.equal(it.photos.length, 1, 'http photo dropped');
  assert.equal(it.photo, 'https://res.cloudinary.com/x.jpg');
  assert.equal(it.openingHours.length, 1, 'incomplete hours row dropped');
  assert.equal(it.mapsUrl, ROW.directionsUrl, 'javascript: link replaced by directions');
});

test('rows that cannot go on a map are dropped', () => {
  assert.equal(toInstaller(null), null);
  assert.equal(toInstaller({ ...ROW, slug: '' }), null);
  assert.equal(toInstaller({ ...ROW, lat: null }), null);
  assert.equal(toInstaller({ ...ROW, lat: 'x' }), null);
  assert.equal(toInstaller({ ...ROW, lat: 120 }), null);
});

test('directions fall back to a built Google Maps link', () => {
  const it = toInstaller({ ...ROW, directionsUrl: undefined });
  assert.equal(it.directionsUrl, directionsUrlFor(9.9816, 76.2999));
  assert.match(it.directionsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=9\.9816%2C76\.2999$/);
});

test('address does not repeat the city', () => {
  assert.equal(fullAddress({ address: '1 Sample Street', city: 'Kochi', state: 'Kerala', pincode: '682016' }), '1 Sample Street, Kochi, Kerala 682016');
  assert.equal(fullAddress({ address: '1 MG Road, Kochi', city: 'Kochi', state: 'Kerala', pincode: '682016' }), '1 MG Road, Kochi, Kerala 682016');
});

test('search: pincode prefix, every word must match, empty shows all', () => {
  const list = [
    { name: 'A', city: 'Kochi', state: 'Kerala', pincode: '682016', services: ['Seat covers'] },
    { name: 'B', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', services: ['Android screen fitting'] },
  ];
  assert.equal(filterInstallers(list, '').length, 2);
  assert.deepEqual(filterInstallers(list, '6820').map((x) => x.name), ['A']);
  assert.deepEqual(filterInstallers(list, 'tamil android').map((x) => x.name), ['B']);
  assert.deepEqual(filterInstallers(list, 'kochi android'), []);
});

test('phone and WhatsApp links', () => {
  assert.equal(telHref('+91 90000 00001'), 'tel:+919000000001');
  assert.equal(telHref(''), null);
  assert.match(whatsappHref('9000000001', 'Shop'), /^https:\/\/wa\.me\/919000000001\?text=Hi%20Shop/);
  assert.equal(whatsappHref('123', 'Shop'), null);
  assert.equal(formatPhone('+919000000001'), '+91 90000 00001');
  assert.equal(formatPhone('0484 123456'), '0484 123456');
});

test('hours read naturally and a missing day is Closed', () => {
  assert.equal(formatTime('09:30'), '9:30 am');
  assert.equal(formatTime('19:00'), '7 pm');
  assert.equal(formatTime('12:00'), '12 pm');
  const w = weekHours([{ day: 'Monday', opens: '09:30', closes: '19:00' }]);
  assert.equal(w.length, 7);
  assert.equal(w[0].text, '9:30 am – 7 pm');
  assert.equal(w[6].text, 'Closed');
});

test('map page: data cannot close the script tag', () => {
  const html = mapHtml([{ slug: 'x', name: '</script><img src=x onerror=alert(1)>', lat: 10, lng: 76 }], { green: '#0a5c33', dark: false });
  assert.equal(html.match(/<\/script>/g).length, 2, 'only the two real script closers');
  assert.ok(!html.includes('<img'));
  assert.equal(scriptJson('\u2028'), '"\\u2028"');
});

test('map page: Leaflet pinned with integrity, bad colour falls back', () => {
  const html = mapHtml([], { green: 'red;}</style>', dark: true });
  assert.ok(html.includes(`integrity="${LEAFLET_CSS_SRI}"`));
  assert.ok(html.includes(`integrity="${LEAFLET_JS_SRI}"`));
  assert.ok(html.includes('leaflet@1.9.4'));
  assert.ok(!html.includes('red;}'));
  assert.ok(html.includes("G='#0a5c33'"));
});
