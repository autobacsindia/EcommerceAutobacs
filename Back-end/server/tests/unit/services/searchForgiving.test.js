/**
 * Joined, split and misspelled searches, from the request to the Atlas query.
 * mongodb-memory-server has no $search, so `aggregate` is stubbed and the queries are
 * inspected; `npm run verify-atlas-search` is what proves they parse and return.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { default: atlas, buildRecall, buildSpellingLane } = await import('../../../services/atlasSearchService.js');
const { default: searchService } = await import('../../../services/searchService.js');
const { getSearchVocabulary, __setSearchVocabulary } = await import('../../../services/searchVocabularyService.js');
const { buildVocabulary } = await import('../../../utils/searchRewrite.js');
const { default: Product } = await import('../../../models/Product.js');
const { default: Vehicle } = await import('../../../models/Vehicle.js');

const names = (n, text) => Array.from({ length: n }, () => ({ name: text }));
const vocab = buildVocabulary([
  ...names(17, 'Foam Cell Suspension Hilux'), ...names(2, 'Foamcell Suspension'), { name: 'Rails', sku: 'WP-21915' },
], { vehicleWords: ['Hilux'] });

const query = (docs) => ({ select: () => ({ maxTimeMS: () => ({ lean: async () => docs }) }) });
const cursor = (docs) => ({ toArray: async () => docs });
let aggregate;
beforeEach(() => {
  __setSearchVocabulary(vocab);
  jest.spyOn(Vehicle, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
  jest.spyOn(atlas, 'suggestCorrection').mockResolvedValue([]);
  aggregate = jest.spyOn(Product.collection, 'aggregate').mockImplementation(() => cursor([]));
});
afterAll(() => __setSearchVocabulary());

const sent = () => JSON.stringify(aggregate.mock.calls);

describe('the spelling lane', () => {
  it('puts score inside each operator and matches a spaced spelling as a phrase', () => {
    const [foam, kit] = buildSpellingLane(['foam cell', 'kit']).compound.should;
    expect(foam.compound.should[0].phrase).toMatchObject({ query: ['foam cell', 'foam cells'], score: expect.any(Object) });
    expect(kit.compound.should[0].text).toMatchObject({ query: ['kit', 'kits'] });
    expect(foam.compound.should[0]).not.toHaveProperty('score');
  });

  it('requires every word', () => {
    expect(buildSpellingLane(['foamcell', 'kit']).compound.minimumShouldMatch).toBe(2);
  });

  it('adds nothing to a search that has no other spelling', () => {
    const base = { tokens: ['winch'], cleanedQuery: 'winch' };
    expect(buildRecall({ ...base, alternatives: [] })).toEqual(buildRecall(base));
  });
});

describe('searchProducts', () => {
  const match = (docs) => aggregate.mockImplementation((pipeline) => cursor(
    JSON.stringify(pipeline).includes('$facet') || JSON.stringify(pipeline).includes('$searchMeta')
      ? [{ total: [{ value: docs.length }], count: { lowerBound: docs.length, total: docs.length } }]
      : docs,
  ));

  it('reads the joined word on the grid and on the sidebar alike', async () => {
    const forGrid = await atlas.resolveSearchContext({ q: 'foamcell' });
    const forSidebar = await atlas.resolveSearchContext({ search: 'foam-cell' });
    expect(forGrid.tokens).toEqual(['foam', 'cell']);
    expect(forSidebar.tokens).toEqual(forGrid.tokens);
    expect(forSidebar.resolved.alternatives).toEqual(forGrid.resolved.alternatives);
  });

  it('says how a misspelled search was read', async () => {
    match([{ _id: '1', name: 'Foam Cell Suspension' }]);
    const result = await atlas.searchProducts({ q: 'suspenson' });
    expect(result.correctedQuery).toEqual({ original: 'suspenson', corrected: 'suspension' });
    expect(result.suggestedProducts).toEqual([]);
  });

  it('says nothing for a correct search', async () => {
    match([{ _id: '1', name: 'Foam Cell Suspension' }]);
    expect((await atlas.searchProducts({ q: 'foam cell' })).correctedQuery).toBeNull();
  });

  it('offers popular active products apart from the results, without the trade price', async () => {
    aggregate.mockImplementation((pipeline) => cursor(
      JSON.stringify(pipeline).includes('{"$limit":4}') ? [{ _id: '9', name: 'Best', tradePricing: { price: 7313 } }] : [],
    ));
    const result = await atlas.searchProducts({ q: 'zzqqxv' });
    expect(result.products).toEqual([]);
    expect(result.pagination?.total ?? result.total).toBe(0);
    expect(result.suggestedProducts).toHaveLength(1);
    expect(JSON.stringify(result)).not.toMatch(/tradePric|7313/);
    const popular = aggregate.mock.calls.map(([p]) => JSON.stringify(p)).find((p) => p.includes('{"$limit":4}'));
    expect(popular).toContain('{"equals":{"path":"isActive","value":true}}');
  });

  it('still answers when the popular products cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    aggregate.mockImplementation((pipeline) => {
      if (JSON.stringify(pipeline).includes('{"$limit":4}')) throw new Error('down');
      return cursor([]);
    });
    await expect(atlas.searchProducts({ q: 'zzqqxv' })).resolves.toMatchObject({ products: [], suggestedProducts: [] });
  });

  it('does not loosen a part number we do not have', async () => {
    await atlas.searchProducts({ q: 'zzqqxv unheard words' });
    const loose = aggregate.mock.calls.length;
    aggregate.mockClear();
    await atlas.searchProducts({ q: 'WP-21999' });
    expect(aggregate.mock.calls.length).toBeLessThan(loose);
  });

  it('keeps the car a requirement while the part is respelled', () => {
    const id = new mongoose.Types.ObjectId();
    const lanes = buildRecall({
      tokens: ['hilux', 'foam', 'cell'], cleanedQuery: 'hilux foam cell', tokenVehicleIds: [id],
      vehicleTokens: ['hilux'], alternatives: [['hilux', 'foamcell']],
    });
    const constrained = lanes.find((l) => l.compound?.must);
    expect(constrained.compound.must).toHaveLength(2);
    expect(JSON.stringify(constrained.compound.must[0])).toContain(String(id));
    expect(JSON.stringify(constrained.compound.must[1])).toContain('foamcell');
  });
});

describe('suggestions', () => {
  it('asks for the spaced spelling, as the results page will', async () => {
    await atlas.getSearchSuggestions('foamcell');
    expect(sent()).toContain('"query":"foam cell"');
  });

  it('looks a full part number up as a phrase, never as loose pieces', async () => {
    await atlas.getSearchSuggestions('WP-21999');
    expect(sent()).toContain('{"phrase":{"query":"WP-21999","path":"sku"}}');
    expect(sent()).not.toContain('"autocomplete":{"query":"WP-21999"');
  });
});

describe('MongoDB fallback', () => {
  it('also finds the other spacing, and does not correct spelling', async () => {
    const joined = await searchService.buildBaseQuery({ search: 'foamcell' });
    const typo = await searchService.buildBaseQuery({ search: 'suspenson' });
    __setSearchVocabulary(buildVocabulary([]));
    expect(typo).toEqual(await searchService.buildBaseQuery({ search: 'suspenson' }));
    // Adds to what the typed spelling finds; never replaces it.
    const asTyped = await searchService.buildBaseQuery({ search: 'foamcell' });
    expect(joined.$or.slice(0, asTyped.$or.length)).toEqual(asTyped.$or);
    expect(joined.$or.length).toBe(asTyped.$or.length + 1);
  });
});

describe('the vocabulary', () => {
  it('is never read by the fallback or a staff list, only reused', async () => {
    __setSearchVocabulary();
    const products = jest.spyOn(Product, 'find');
    await searchService.buildBaseQuery({ search: 'foamcell' });
    expect(products).not.toHaveBeenCalled();
  });

  it('is read once for many searches at the same time, cars included', async () => {
    __setSearchVocabulary();
    const products = jest.spyOn(Product, 'find').mockReturnValue(query([{ name: 'Foam Cell' }]));
    jest.spyOn(Vehicle, 'find').mockReturnValue(query([{ make: 'Skoda', model: 'Kushaq' }]));
    const [a, b] = await Promise.all([getSearchVocabulary(), getSearchVocabulary()]);
    expect(a).toBe(b);
    expect(products).toHaveBeenCalledTimes(1);
    expect(products.mock.calls[0][0]).toEqual({ isActive: true });
    expect(a.vehicles.has('kushaq')).toBe(true);
  });

  it('is optional: a failed read means the words are searched as typed', async () => {
    __setSearchVocabulary();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(Product, 'find').mockImplementation(() => { throw new Error('down'); });
    expect((await atlas.resolveSearchContext({ q: 'foamcell' })).tokens).toEqual(['foamcell']);
  });
});
