import {
  formatFitYears,
  fitYearLabels,
  toFitYearInputs,
  fitYearInputError,
  toFitYearPayload,
} from './vehicleFitYears';

const NOW = new Date('2026-12-09T00:00:00Z');
const name = (id: string) => (id === 'a' ? 'Toyota Fortuner' : 'Toyota Hilux');

describe('formatFitYears', () => {
  it.each([
    [{ yearFrom: 2016, yearTo: 2023 }, '2016–2023'],
    [{ yearFrom: 2020, yearTo: null }, '2020 onwards'],
    [{ yearFrom: 2020 }, '2020 onwards'],
    [{ yearFrom: 2020, yearTo: 2020 }, '2020'],
    [null, ''],
  ])('%p → %p', (r, out) => expect(formatFitYears(r)).toBe(out));
});

describe('fitYearLabels', () => {
  it('maps vehicle id (plain or populated) to a label', () => {
    const m = fitYearLabels([
      { vehicle: 'a', yearFrom: 2016, yearTo: null },
      { vehicle: { _id: 'b' }, yearFrom: 2016, yearTo: 2023 },
    ]);
    expect(m.get('a')).toBe('2016 onwards');
    expect(m.get('b')).toBe('2016–2023');
  });

  it('is empty when the product has no years', () => {
    expect(fitYearLabels(undefined).size).toBe(0);
  });
});

describe('admin form round trip', () => {
  it('saved rows → inputs → payload', () => {
    const inputs = toFitYearInputs([{ vehicle: 'a', yearFrom: 2016, yearTo: null }]);
    expect(inputs).toEqual({ a: { from: '2016', to: '' } });
    expect(toFitYearPayload(['a'], inputs)).toEqual([{ vehicle: 'a', yearFrom: 2016, yearTo: null }]);
  });

  it('drops unticked vehicles and blank rows from the payload', () => {
    const inputs = { a: { from: '2016', to: '2020' }, b: { from: '', to: '' } };
    expect(toFitYearPayload(['b'], inputs)).toEqual([]);
  });
});

describe('fitYearInputError', () => {
  it('accepts blanks and good ranges', () => {
    expect(fitYearInputError(['a', 'b'], { a: { from: '2016', to: '' }, b: { from: '', to: '' } }, name, NOW)).toBeNull();
  });

  it.each([
    [{ from: '', to: '2019' }, /first model year/],
    [{ from: '2020', to: '2016' }, /cannot be before/],
    [{ from: '16', to: '' }, /4 digits/],
    [{ from: '2031', to: '' }, /4 digits/],
  ])('rejects %p and names the car', (input, msg) => {
    const err = fitYearInputError(['a'], { a: input }, name, NOW);
    expect(err).toMatch(msg);
    expect(err).toMatch(/^Toyota Fortuner:/);
  });

  it('ignores a bad row for a vehicle that is no longer ticked', () => {
    expect(fitYearInputError([], { a: { from: '2020', to: '2016' } }, name, NOW)).toBeNull();
  });
});
