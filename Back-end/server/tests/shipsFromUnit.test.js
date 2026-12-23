/**
 * The wording and rules of "ships from" (utils/shipsFrom.js, config/shipsFromCities.js).
 * What must hold: only a listed city and fixed words ever come out; a place stops being
 * shown the moment the line's supplier changes; nothing is promised on an order that is
 * cancelled, returned or refunded.
 */
import { SHIPS_FROM_CITIES, canonicalCity } from '../config/shipsFromCities.js';
import {
  GENERAL_FROM, customerShipsFrom, lineSources, placeLabel, shipToLabel, joinPlaces,
} from '../utils/shipsFrom.js';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const order = ({ lines, snap = [], ...over } = {}) => ({
  status: 'processing', paymentStatus: 'paid',
  shippingAddress: { fullName: 'Ravi', city: 'Kochi', state: 'Kerala' },
  items: [{ _id: A, name: 'Light', quantity: 1 }, { _id: B, name: 'Rack', quantity: 1 }],
  workflow: {
    enteredAt: new Date(),
    lines: lines || [{ itemId: A, stock: 'in_stock', supplierName: 'Sharma Traders' }, { itemId: B, stock: 'in_stock', supplierName: 'sharma  traders' }],
    shipsFrom: snap.length ? { rev: 1, lines: snap.map(([itemId, ...places]) => ({ itemId, places: places.map(([source, city]) => ({ source, city })) })) } : undefined,
  },
  ...over,
});
const S = 's:sharma traders';

describe('cities', () => {
  test('the list has no duplicates and every name reads back as itself', () => {
    expect(new Set(SHIPS_FROM_CITIES).size).toBe(SHIPS_FROM_CITIES.length);
    for (const c of SHIPS_FROM_CITIES) expect(canonicalCity(c)).toBe(c);
  });
  test('older names and spacing are understood; anything else is not a city', () => {
    expect(canonicalCity('  new   DELHI ')).toBe('Delhi');
    expect(canonicalCity('Bangalore')).toBe('Bengaluru');
    for (const bad of ['Sharma Traders, Delhi', 'Delhi - Karol Bagh', '', null, undefined, {}, 'constructor', '__proto__']) expect(canonicalCity(bad)).toBe('');
  });
});

describe('labels', () => {
  test('partner and own warehouse', () => {
    expect(placeLabel({ city: 'Delhi' })).toBe('Partner warehouse, Delhi');
    expect(placeLabel({ own: true, city: 'Cochin' })).toBe('Autobacs warehouse, Kochi');
    expect(placeLabel({ city: 'Sharma Traders' })).toBe('');
  });
  test('ship to', () => {
    expect(shipToLabel({ city: 'Kochi', state: 'Kerala' })).toBe('Kochi, Kerala');
    expect(shipToLabel({ city: 'Delhi', state: 'delhi' })).toBe('Delhi');
    expect(shipToLabel(undefined)).toBe('');
  });
  test('joining', () => {
    expect(joinPlaces(['a'])).toBe('a');
    expect(joinPlaces(['a', 'b', 'c'])).toBe('a; b and c');
  });
});

describe('sources of a line', () => {
  test('two parts from one supplier are one place; replaced parts are not places', () => {
    expect(lineSources({ stock: 'in_stock', parts: [
      { _id: 1, status: 'active', supplierName: 'Alpha' }, { _id: 2, status: 'active', supplierName: 'ALPHA' }, { _id: 3, status: 'replaced', supplierName: 'Old' },
    ] }).map((s) => s.source)).toEqual(['s:alpha']);
  });
  test('a supplier named "own" is not our warehouse; out of stock ships from nowhere', () => {
    expect(lineSources({ stock: 'in_stock', supplierName: 'Own' })).toEqual([{ source: 's:own', own: false, supplierName: 'Own' }]);
    expect(lineSources({ stock: 'own_stock', supplierName: 'Alpha' })[0].own).toBe(true);
    expect(lineSources({ stock: 'out_of_stock', supplierName: 'Alpha' })).toEqual([]);
    expect(lineSources(undefined)).toEqual([]);
  });
});

describe('what the customer reads', () => {
  test('before anyone confirms: the general wording', () => {
    expect(customerShipsFrom(order())).toEqual({
      confirmed: false, from: GENERAL_FROM, to: 'Kochi, Kerala',
      note: 'Your order ships through our nationwide warehouse network. The city appears here once our team confirms it.',
    });
    expect(customerShipsFrom({ ...order(), workflow: undefined, status: 'awaiting_payment', paymentStatus: 'pending' }).confirmed).toBe(false);
  });
  test('one city for everything', () => {
    expect(customerShipsFrom(order({ snap: [[A, [S, 'Delhi']], [B, [S, 'Delhi']]] }))).toEqual({
      confirmed: true, from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '',
    });
  });
  test('two cities: both, and which item from where', () => {
    const o = order({
      lines: [{ itemId: A, stock: 'in_stock', supplierName: 'Alpha' }, { itemId: B, stock: 'own_stock' }],
      snap: [[A, ['s:alpha', 'Mumbai']], [B, ['own', 'Kochi']]],
    });
    const v = customerShipsFrom(o);
    expect(v.from).toBe('Partner warehouse, Mumbai and Autobacs warehouse, Kochi');
    expect(v.note).toBe('Your items ship from different places, so they may arrive on different days.');
    expect(v.items).toEqual([{ itemId: A, from: 'Partner warehouse, Mumbai' }, { itemId: B, from: 'Autobacs warehouse, Kochi' }]);
  });
  test('one item confirmed, one not', () => {
    const v = customerShipsFrom(order({ snap: [[A, [S, 'Delhi']]] }));
    expect(v.note).toBe('The rest of your order ships through our nationwide warehouse network.');
    expect(v.items[1].from).toBe(GENERAL_FROM);
  });
  test('supplier changed after confirming: back to the general wording, never the old city', () => {
    const o = order({ snap: [[A, [S, 'Delhi']], [B, [S, 'Delhi']]] });
    o.workflow.lines = o.workflow.lines.map((l) => ({ ...l, supplierName: 'Gupta Motors' }));
    expect(customerShipsFrom(o).from).toBe(GENERAL_FROM);
  });
  test('a cancelled item is left out', () => {
    const o = order({ snap: [[A, [S, 'Delhi']]], cancellations: [{ lines: [{ itemId: B, quantity: 1 }] }] });
    expect(customerShipsFrom(o)).toEqual({ confirmed: true, from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '' });
  });
  test.each(['cancelled', 'returned'])('%s: nothing', (status) => {
    expect(customerShipsFrom(order({ status, snap: [[A, [S, 'Delhi']]] }))).toBeNull();
  });
  test('refunded: nothing. Sent: the city if confirmed, else nothing', () => {
    expect(customerShipsFrom(order({ paymentStatus: 'refunded' }))).toBeNull();
    expect(customerShipsFrom(order({ status: 'shipped' }))).toBeNull();
    expect(customerShipsFrom(order({ status: 'delivered', snap: [[A, [S, 'Delhi']], [B, [S, 'Delhi']]] })).from).toBe('Partner warehouse, Delhi');
  });
  test('a bad stored city can never reach a customer', () => {
    const v = customerShipsFrom(order({ snap: [[A, [S, 'Sharma Traders, Karol Bagh']]] }));
    expect(JSON.stringify(v)).not.toMatch(/sharma|karol/i);
    expect(v.confirmed).toBe(false);
  });
});
