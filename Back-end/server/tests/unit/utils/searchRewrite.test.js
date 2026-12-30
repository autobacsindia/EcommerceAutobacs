import {
  buildVocabulary, isPartNumber, rewriteSearch, searchWords, soundKey,
} from '../../../utils/searchRewrite.js';

/** n products whose names contain `text`, so frequency can be controlled. */
const times = (n, text) => Array.from({ length: n }, (_, i) => ({ name: `${text} item${i}x` }));

const vocab = buildVocabulary([
  ...times(17, 'Ironman Foam Cell Suspension Toyota Fortuner'),
  ...times(2, 'Ironman Foamcell Suspension Pajero'),
  ...times(4, 'Foam Cell Kit Toyota Hilux'),
  ...times(12, 'RhinoPro Brake Pads Thar'),
  ...times(2, 'Break light LED'),
  ...times(6, 'Subwoofer JBL'),
  ...times(5, 'Mahindra XUV 700 Side Step'),
  ...times(2, 'XUV700 Bumper'),
  ...times(5, 'XUV500 Suspension'),
  ...times(8, 'Winch 4x4'),
  ...times(5, 'Isuzu D-Max Snorkel'),
  ...times(4, 'Dr. Nano shocks for D-Max'),
  { name: 'Roof Rails', sku: 'WP-21915' },
], {
  vehicleWords: ['Toyota', 'Fortuner', 'Hilux', 'Thar', 'XUV700', 'D-Max', 'Tigor', 'Tiger', 'Kiger', 'Ford'],
  protectedWords: ['amplifier'],
});

const read = (term, options) => rewriteSearch(term, vocab, options);

describe('spacing', () => {
  it.each(['foam cell', 'Foam Cell', 'foamcell', 'foam-cell', 'FOAM  CELL'])('reads "%s" as foam cell', (term) => {
    const result = read(term);
    expect(result.tokens).toEqual(['foam', 'cell']);
    expect(result.alternatives).toContainEqual(['foamcell']);
  });

  it('keeps the rest of the search around a joined word', () => {
    expect(read('hilux foamcell').tokens).toEqual(['hilux', 'foam', 'cell']);
  });

  it('joins words our titles write as one', () => {
    expect(read('sub woofer')).toMatchObject({ tokens: ['subwoofer'], corrected: 'subwoofer' });
    expect(read('4 x 4').tokens).toEqual(['4x4']);
    expect(read('for tuner').tokens).toEqual(['fortuner']);
  });

  it('searches both spellings when both are in use, without announcing a correction', () => {
    for (const term of ['xuv700', 'xuv 700']) {
      const result = read(term);
      const spellings = [result.tokens, ...result.alternatives].map((l) => l.join(' '));
      expect(spellings).toEqual(expect.arrayContaining(['xuv700', 'xuv 700']));
      expect(result.corrected).toBeNull();
    }
  });

  it('does not mistake "for d-max" for the car maker Ford', () => {
    expect(read('ford').tokens).toEqual(['ford']);
    expect(read('ford').alternatives).toEqual([]);
  });
});

describe('spelling', () => {
  it.each([
    ['suspenson', 'suspension'],
    ['ironmen', 'ironman'],
    ['fortunar', 'fortuner'],
    ['foam sell', 'foam cell'],
    ['break pads', 'brake pads'],
    ['wnich', 'winch'],
    ['amplifer', 'amplifier'],
  ])('reads "%s" as "%s"', (typed, corrected) => {
    const result = read(typed);
    expect(result.corrected).toBe(corrected);
    // What was typed stays searchable: it may be a product added a minute ago.
    expect(result.alternatives).toContainEqual(typed.split(' '));
  });

  it.each(['suspension', 'foam cell', 'brake pads', 'break light', 'fortuner', 'winch'])(
    'never rewrites the correct search "%s"', (term) => {
      expect(read(term)).toMatchObject({ tokens: term.split(' '), corrected: null });
    });

  it.each(['tigor', 'kiger', 'tiger'])('never turns one car into another: %s', (car) => {
    expect(read(`${car} bumper`).tokens[0]).toBe(car);
  });

  it('leaves a car alone when two cars fit equally well', () => {
    expect(read('tiker').tokens).toEqual(['tiker']);
  });

  it('leaves a word with no sensible match alone', () => {
    expect(read('zzqqxv')).toEqual({ tokens: ['zzqqxv'], alternatives: [], typed: 'zzqqxv', corrected: null });
  });

  it('can be switched off, leaving spacing on', () => {
    expect(read('ironmen', { spelling: false }).tokens).toEqual(['ironmen']);
    expect(read('foamcell', { spelling: false }).tokens).toEqual(['foam', 'cell']);
  });
});

describe('part numbers', () => {
  it.each(['WP-21915', 'wp-21999', 'AB/12345'])('matches %s as it stands', (term) => {
    expect(isPartNumber(term)).toBe(true);
    expect(read(term)).toMatchObject({ alternatives: [], corrected: null });
  });

  it.each(['d-max', 'foam-cell', '4x4', 'fortuner 2016', '2016-2021'])('%s is not a part number', (term) => {
    expect(isPartNumber(term)).toBe(false);
  });

  it('never corrects a word containing a digit', () => {
    expect(read('xuv800').tokens).toEqual(['xuv800']);
    expect(read('rm12399').corrected).toBeNull();
  });
});

describe('half-typed words (dropdown)', () => {
  it('already offers the spaced spelling', () => {
    expect(read('foamce', { partial: true }).tokens).toEqual(['foam', 'ce']);
  });

  it('does not correct a word that is simply unfinished', () => {
    expect(read('suspen', { partial: true })).toMatchObject({ tokens: ['suspen'], corrected: null });
  });
});

describe('safety', () => {
  it('searches exactly what was typed when there is no vocabulary', () => {
    for (const none of [null, buildVocabulary([])]) {
      expect(rewriteSearch('foamcell', none)).toEqual({
        tokens: ['foamcell'], alternatives: [], typed: 'foamcell', corrected: null,
      });
    }
  });

  it.each(['', '   ', '---', null, undefined])('copes with an empty search %p', (term) => {
    expect(read(term)).toMatchObject({ tokens: [], alternatives: [] });
  });

  it('caps the alternatives and leaves very long searches alone', () => {
    expect(read('foamcell subwoofer xuv700 winch d-max').alternatives.length).toBeLessThanOrEqual(5);
    const long = 'ironmen foamcell a1 b2 c3 d4 e5 f6 g7';
    expect(read(long).tokens).toEqual(long.split(' '));
  });

  it('stays quick on hostile input', () => {
    const start = Date.now();
    read('a'.repeat(200));
    read(Array.from({ length: 8 }, (_, i) => `suspensio${'x'.repeat(i)}`).join(' '));
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('helpers', () => {
  it('splits on hyphens and slashes but keeps decimals and thousands', () => {
    expect(searchWords('Foam-Cell 4.5" 9,500lb R/T, black')).toEqual(['foam', 'cell', '4.5', '9,500lb', 'r', 't', 'black']);
  });

  it('gives words that sound alike the same key', () => {
    expect(soundKey('sell')).toBe(soundKey('cell'));
    expect(soundKey('break')).toBe(soundKey('brake'));
    expect(soundKey('winch')).not.toBe(soundKey('wrench'));
  });
});
