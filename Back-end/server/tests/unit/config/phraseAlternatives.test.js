import { phraseAlternatives, PHRASE_EQUIVALENTS } from '../../../config/searchSynonyms.js';
import { buildRecall } from '../../../services/atlasSearchService.js';

describe('phraseAlternatives', () => {
  it('rewrites a two-word part name into its equivalents, plural or not', () => {
    const expected = [['crysta', 'tail', 'light'], ['crysta', 'taillight']];
    expect(phraseAlternatives(['crysta', 'tail', 'lamp'])).toEqual(expected);
    expect(phraseAlternatives(['Crysta', 'tail', 'lamps'])).toEqual(expected);
  });

  it('rewrites a one-word spelling into the two-word ones', () => {
    expect(phraseAlternatives(['polo', 'headlamp'])).toContainEqual(['polo', 'head', 'light']);
  });

  it('collapses a query that names the same part twice', () => {
    expect(phraseAlternatives(['thar', 'side', 'steps', 'running', 'boards']))
      .toContainEqual(['thar', 'side', 'step']);
  });

  it('leaves unrelated and partial phrases alone', () => {
    for (const tokens of [[], ['lamp'], ['tail'], ['lamp', 'tail'], ['tail', 'gate', 'lamp'], ['bmw', 'steering', 'wheels']]) {
      expect(phraseAlternatives(tokens)).toEqual([]);
    }
  });

  it('searches the correct spelling for "headlite"', () => {
    expect(phraseAlternatives(['headlite'])).toContainEqual(['headlight']);
  });

  it('keeps the dictionary in the lowercase singular form the matcher compares', () => {
    for (const phrase of PHRASE_EQUIVALENTS.flat()) {
      expect(phrase).toBe(phrase.toLowerCase());
      for (const word of phrase.split(' ')) expect(word).not.toMatch(/s$/);
    }
  });
});

describe('buildRecall with an equivalent part name', () => {
  it('adds one lane per alternative and requires every token in it', () => {
    const plain = buildRecall({ tokens: ['crysta', 'side', 'mirror'] });
    const lanes = buildRecall({ tokens: ['crysta', 'tail', 'lamp'] });
    const added = lanes.slice(plain.length);

    expect(added).toHaveLength(2);
    expect(added[0].compound.minimumShouldMatch).toBe(3);
    const words = added[0].compound.should.map((c) => c.compound.should[0].text.query);
    // Both forms: the index does not stem, so 'light' alone misses "Tail Lights".
    expect(words).toEqual([['crysta', 'crystas'], ['tail', 'tails'], ['light', 'lights']]);
  });

  it('keeps score inside the operator and ranks below the literal lane', () => {
    const lanes = buildRecall({ tokens: ['tail', 'lamp'] });
    const nameBoost = (lane) => lane.compound.should[0].compound.should[0].text.score.boost.value;
    expect(nameBoost(lanes.at(-1))).toBeLessThan(nameBoost(lanes[0]));
  });
});
