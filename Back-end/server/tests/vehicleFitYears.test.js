/**
 * utils/vehicleFitYears.js — the write-path validator and the backfill's text
 * parser. Titles below are real catalogue titles from the 2026-12-09 audit.
 */
import {
  normalizeVehicleFitYears,
  parseYearRanges,
  proposeFitYears,
  formatFitYears,
  FitYearsError,
  planProductFitYears,
  fitKey,
} from '../utils/vehicleFitYears.js';

const NOW = new Date('2026-12-09T00:00:00Z');
const A = '64b000000000000000000001';
const B = '64b000000000000000000002';

describe('normalizeVehicleFitYears', () => {
  test('keeps a valid range and an open-ended one', () => {
    expect(normalizeVehicleFitYears(
      [{ vehicle: A, yearFrom: '2016', yearTo: '2023' }, { vehicle: B, yearFrom: 2020, yearTo: '' }],
      [A, B], NOW,
    )).toEqual([
      { vehicle: A, yearFrom: 2016, yearTo: 2023 },
      { vehicle: B, yearFrom: 2020, yearTo: null },
    ]);
  });

  test('empty / missing input is the normal "no years" state', () => {
    expect(normalizeVehicleFitYears(undefined, [A], NOW)).toEqual([]);
    expect(normalizeVehicleFitYears('', [A], NOW)).toEqual([]);
    expect(normalizeVehicleFitYears([{ vehicle: A, yearFrom: '', yearTo: '' }], [A], NOW)).toEqual([]);
  });

  test('drops rows for a vehicle that is no longer ticked', () => {
    expect(normalizeVehicleFitYears([{ vehicle: B, yearFrom: 2016 }], [A], NOW)).toEqual([]);
  });

  test('accepts populated vehicle docs for compatibleVehicles', () => {
    expect(normalizeVehicleFitYears([{ vehicle: A, yearFrom: 2016 }], [{ _id: A }], NOW))
      .toEqual([{ vehicle: A, yearFrom: 2016, yearTo: null }]);
  });

  test.each([
    [{ vehicle: A, yearTo: 2019 }, /first model year/],
    [{ vehicle: A, yearFrom: 2020, yearTo: 2016 }, /cannot be before/],
    [{ vehicle: A, yearFrom: 1900 }, /whole years/],
    [{ vehicle: A, yearFrom: 2031 }, /whole years/],
    [{ vehicle: A, yearFrom: '20x6' }, /whole years/],
    [{ vehicle: A, yearFrom: 2016.5 }, /whole years/],
  ])('rejects %p', (row, msg) => {
    expect(() => normalizeVehicleFitYears([row], [A], NOW)).toThrow(msg);
    expect(() => normalizeVehicleFitYears([row], [A], NOW)).toThrow(FitYearsError);
  });

  test('next year is allowed (new models go on sale late in the year)', () => {
    expect(normalizeVehicleFitYears([{ vehicle: A, yearFrom: 2027 }], [A], NOW)).toHaveLength(1);
  });

  test('two ranges for one vehicle are rejected, not silently merged', () => {
    expect(() => normalizeVehicleFitYears(
      [{ vehicle: A, yearFrom: 2009, yearTo: 2012 }, { vehicle: A, yearFrom: 2016 }], [A], NOW,
    )).toThrow(/only one year range/);
  });

  test('a non-list is rejected', () => {
    expect(() => normalizeVehicleFitYears({ vehicle: A }, [A], NOW)).toThrow(FitYearsError);
  });
});

describe('formatFitYears', () => {
  test.each([
    [{ yearFrom: 2016, yearTo: 2023 }, '2016–2023'],
    [{ yearFrom: 2020, yearTo: null }, '2020 onwards'],
    [{ yearFrom: 2020, yearTo: 2020 }, '2020'],
    [null, ''],
  ])('%p → %p', (r, out) => expect(formatFitYears(r)).toBe(out));
});

const yrs = (text) => parseYearRanges(text, NOW).map(({ yearFrom, yearTo }) => [yearFrom, yearTo]);

describe('parseYearRanges', () => {
  test.each([
    ['Suzuki Swift (2018–2023) Carbon Fiber Hood', [[2018, 2023]]],
    ['TRD skirting kit for Fortuner type 2 (2012- 2016)', [[2012, 2016]]],
    ['Honda City (2014 to2016) Projector Headlights', [[2014, 2016]]],
    ['Wheel Spacers for Suzuki Jimny [2018 – 2025]', [[2018, 2025]]],
    ['Snorkel for Pajero SFX (2002-12)', [[2002, 2012]]],
    ['Toyota Fortuner Automatic Side Steps with LED (2017-24)', [[2017, 2024]]],
    ['GR Sport Spoiler for Toyota Fortuner 2017+ and Legender', [[2017, null]]],
    ['Spoiler for BMW M2, M3, M4 (G87, G80, G82 | 2020-Present)', [[2020, null]]],
    ['for the Defender 110 and 90 models (2020 and onwards).', [[2020, null]]],
    ['i20 III / N Line / VENUE (2020 >) – 1.0L Turbo', [[2020, null]]],
    ['Mahindra Thar 2020 Convertible Soft Top', [[2020, 2020]]],
    ['Suspension Kit for Innova Hycross Hybrid & Invicto (2023-On)', [[2023, null]]],
    ['i20 III / VENUE (2020 &gt;)'.replace('&gt;', '>'), [[2020, null]]],
  ])('%s', (text, expected) => expect(yrs(text)).toEqual(expected));

  test('a year followed by "Style" is a look, not a fit', () => {
    expect(yrs('Wrangler 2024 Style Imported ABS Grill For Mahindra Thar')).toEqual([]);
  });

  test('a year right after "Style" is a look, not a fit', () => {
    expect(yrs('Mustang Style (2025) Headlights for Ford Endeavour')).toEqual([]);
  });

  test('template placeholders are ignored', () => {
    expect(yrs('Compatibility: Volkswagen Polo [confirm years: e.g. 2010–2022 / GT / TSI]')).toEqual([]);
    expect(yrs('Compatibility: Jeep Wrangler [confirm: JL 2018+ / JK]')).toEqual([]);
  });

  test('numbers that are not years are ignored', () => {
    expect(yrs('Baseus 20000mAh CarPower Bank 2000A 12V')).toEqual([]);
    expect(yrs('Auxbeam 5 Inch 132W LED Pods')).toEqual([]);
  });

  test('backwards and future ranges are dropped', () => {
    expect(yrs('fits 2020-2016')).toEqual([]);
    expect(yrs('fits 2035+')).toEqual([]);
  });
});

const fortuner = { make: 'Toyota', model: 'Fortuner' };
const hilux = { make: 'Toyota', model: 'Hilux' };

describe('proposeFitYears', () => {
  test('title range next to the vehicle name → high', () => {
    const r = proposeFitYears({ name: 'Legender style taillights for fortuner 2016+' }, fortuner, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2016, yearTo: null, confidence: 'high', source: 'title' });
    expect(r.evidence).toMatch(/fortuner 2016\+/);
  });

  test('a shared range covering two named vehicles goes to both', () => {
    const p = { name: 'Wheel Spacers for Toyota Hilux and Fortuner (2005–2025)' };
    expect(proposeFitYears(p, fortuner, 2, NOW)).toMatchObject({ yearFrom: 2005, yearTo: 2025, confidence: 'high' });
  });

  test('a range not next to the car name is only a suggestion', () => {
    const r = proposeFitYears({ name: 'Dry Carbon Rear Spoiler for BMW M2 G87 (2023-Present)' }, { make: 'BMW', model: '3 series' }, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2023, yearTo: null, confidence: 'medium' });
  });

  test('only the first word of a longer model name is only a suggestion', () => {
    const r = proposeFitYears({ name: 'Scorpio 2002 - 2022 Metal Bumper' }, { make: 'Mahindra', model: 'Scorpio N' }, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2002, yearTo: 2022, confidence: 'medium' });
  });

  test('a comma between the car and the years means a different car', () => {
    const r = proposeFitYears({
      name: 'BMC Air Filter for Honda',
      specifications: [{ key: 'models', value: 'JAZZ/AMAZE/MOBILIO/ BR-V, CITY - VIth GEN 2015>' }],
    }, { make: 'Honda', model: 'Amaze' }, 5, NOW);
    expect(r.confidence).not.toBe('high');
  });

  test('years belong to the car before them, not the one after "&"', () => {
    const p = { name: 'Recliner Seats – Toyota Fortuner 2016+ & Innova Crysta' };
    expect(proposeFitYears(p, fortuner, 2, NOW).confidence).toBe('high');
    expect(proposeFitYears(p, { make: 'Toyota', model: 'Innova Crysta' }, 2, NOW).confidence).not.toBe('high');
  });

  test('a lone year in the title is only a suggestion', () => {
    const r = proposeFitYears({ name: 'Mahindra Thar 2020 Trunk Storage Bag' }, { make: 'Mahindra', model: 'Thar' }, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2020, yearTo: 2020, confidence: 'medium' });
  });

  test('description years are only a suggestion', () => {
    const r = proposeFitYears({
      name: 'Automatic side steps for toyota hilux',
      description: '<p>Designed specifically for the 2016–2023 Hilux models.</p>',
    }, hilux, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2016, yearTo: 2023, confidence: 'medium', source: 'description' });
  });

  test('a fitment spec row counts like the title', () => {
    const r = proposeFitYears({
      name: 'Side Steps',
      specifications: [{ key: 'Compatibility', value: 'Toyota Fortuner 2016-2023' }],
    }, fortuner, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2016, yearTo: 2023, confidence: 'high', source: 'specifications' });
  });

  test('a multi-model catalogue line is only a suggestion, even in a spec row', () => {
    const r = proposeFitYears({
      name: 'BMC Air Filter for Maruti Suzuki',
      specifications: [{ key: 'models', value: 'BALENO 15>, DZIRE 18>, SWIFT DEZIRE PETROL 2004>10, ERTIGA 2012-2018, CIAZ 2014+' }],
    }, { make: 'Maruti', model: 'Swift' }, 3, NOW);
    expect(r).toMatchObject({ yearFrom: 2004, yearTo: 2010, confidence: 'medium' });
  });

  test('HTML entities are decoded before reading years', () => {
    const r = proposeFitYears({ name: 'Air filter', description: '<li>VENUE (2020 &gt;) – 1.0L</li>' }, { make: 'Hyundai', model: 'Venue' }, 1, NOW);
    expect(r).toMatchObject({ yearFrom: 2020, yearTo: null });
  });

  test('conversion kits are never auto-filled: their years describe the new look', () => {
    const r = proposeFitYears({ name: 'Isuzu Dmax facelift bodykit 2012-20 to 2021-23' }, { make: 'Isuzu', model: 'D-Max' }, 1, NOW);
    expect(r.confidence).toBe('none');
    expect(r.evidence).toMatch(/conversion/);
  });

  test('several different ranges for one vehicle → none, with a note', () => {
    const r = proposeFitYears({
      name: 'LC Style tail lights for fortuner',
      description: 'Perfectly engineered for Type 3 (2016–2020), Type 4 (2021–2023).',
    }, fortuner, 1, NOW);
    expect(r.confidence).toBe('none');
    expect(r.evidence).toMatch(/several years/);
  });

  test('another vehicle\'s range is not borrowed when the product fits several', () => {
    const r = proposeFitYears({ name: 'Hamer bull bar for Isuzu D-Max ( 2021 – 2024 )' }, hilux, 2, NOW);
    expect(r.confidence).toBe('none');
  });

  test('no years anywhere → none', () => {
    expect(proposeFitYears({ name: 'Mahindra XUV700 Front and Rear Guard Kit' }, { make: 'Mahindra', model: 'XUV700' }, 1, NOW))
      .toMatchObject({ confidence: 'none', yearFrom: null });
  });
});

describe('planProductFitYears', () => {
  const P = '650000000000000000000009';
  const vehicles = new Map([[A, { make: 'Toyota', model: 'Fortuner' }], [B, { make: 'Toyota', model: 'Hilux' }]]);

  test('fills a high-confidence fit and lists the rest for staff', () => {
    const { rows, next } = planProductFitYears({
      _id: P, name: 'GR Sport Spoiler for Toyota Fortuner 2017+', compatibleVehicles: [A, B],
    }, vehicles, new Map(), NOW);
    expect(rows.map((r) => [r.vehicle, r.action])).toEqual([['Toyota Fortuner', 'fill'], ['Toyota Hilux', 'staff']]);
    expect(next).toEqual([{ vehicle: A, yearFrom: 2017, yearTo: null }]);
  });

  test('never overwrites years already saved (re-runs are no-ops)', () => {
    const { rows, next } = planProductFitYears({
      _id: P, name: 'GR Sport Spoiler for Toyota Fortuner 2017+', compatibleVehicles: [A],
      vehicleFitYears: [{ vehicle: A, yearFrom: 2016, yearTo: 2020 }],
    }, vehicles, new Map(), NOW);
    expect(rows[0]).toMatchObject({ action: 'keep', yearFrom: 2016, yearTo: 2020 });
    expect(next).toBeNull();
  });

  test('a suggestion is not written', () => {
    const { rows, next } = planProductFitYears({
      _id: P, name: 'Side steps for Fortuner', description: 'fits 2016–2023 models', compatibleVehicles: [A],
    }, vehicles, new Map(), NOW);
    expect(rows[0].action).toBe('suggest');
    expect(next).toBeNull();
  });

  test('a staff-approved row is written with the staff years, keeping saved ones', () => {
    const approved = new Map([[fitKey(P, B), { yearFrom: 2016, yearTo: 2023 }]]);
    const { rows, next } = planProductFitYears({
      _id: P, name: 'Bumper', compatibleVehicles: [A, B],
      vehicleFitYears: [{ vehicle: A, yearFrom: 2009, yearTo: 2012 }],
    }, vehicles, approved, NOW);
    expect(rows.map((r) => r.action)).toEqual(['keep', 'approved']);
    expect(next).toEqual([
      { vehicle: A, yearFrom: 2009, yearTo: 2012 },
      { vehicle: B, yearFrom: 2016, yearTo: 2023 },
    ]);
  });

  test('a bad staff row fails loudly instead of being stored', () => {
    const approved = new Map([[fitKey(P, A), { yearFrom: 2023, yearTo: 2016 }]]);
    expect(() => planProductFitYears({ _id: P, name: 'x', compatibleVehicles: [A] }, vehicles, approved, NOW))
      .toThrow(FitYearsError);
  });

  test('a fit pointing at a deleted vehicle is skipped', () => {
    const { rows } = planProductFitYears({ _id: P, name: 'x', compatibleVehicles: ['650000000000000000000077'] }, vehicles, new Map(), NOW);
    expect(rows).toEqual([]);
  });
});
