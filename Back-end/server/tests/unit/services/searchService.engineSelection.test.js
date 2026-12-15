import { getSearchEngine } from '../../../services/searchService.js';
import atlasSearchService from '../../../services/atlasSearchService.js';

/**
 * The engine switch is the rollback plan, so it is tested as one.
 *
 * Atlas Search is the only engine (Elasticsearch was deleted in 2026-12). Any
 * other SEARCH_ENGINE value means "no engine": every search takes the MongoDB
 * fallback, as it did when Elasticsearch was disabled. That keeps a Railway
 * variable change plus a restart a valid way to take Atlas out of the path —
 * which only holds if the engine is resolved per call, as pinned below.
 */
const CONTRACT = [
  'isConnected',
  'searchProducts',
  'getIndexedDocumentCount',
  'getSearchSuggestions',
  'getSearchAnalytics',
  'logSearchQuery',
];

describe('getSearchEngine', () => {
  const original = process.env.SEARCH_ENGINE;
  afterEach(() => {
    if (original === undefined) delete process.env.SEARCH_ENGINE;
    else process.env.SEARCH_ENGINE = original;
  });

  it('selects Atlas Search on an exact opt-in', () => {
    process.env.SEARCH_ENGINE = 'atlas';
    expect(getSearchEngine()).toBe(atlasSearchService);
  });

  it('uses no engine when unset or unrecognised, so search runs on the Mongo fallback', async () => {
    // Includes the retired value 'elastic': an environment still carrying it
    // must degrade to the fallback, not crash.
    for (const value of [undefined, 'elastic', 'Atlas', 'ATLAS', 'atlas-search', 'mongodb', '']) {
      if (value === undefined) delete process.env.SEARCH_ENGINE;
      else process.env.SEARCH_ENGINE = value;
      const engine = getSearchEngine();
      expect(engine).not.toBe(atlasSearchService);
      await expect(engine.isConnected()).resolves.toBe(false);
      await expect(engine.getIndexedDocumentCount()).resolves.toBeNull();
    }
  });

  it('the no-engine stub fails loudly if a caller skips the isConnected() check', async () => {
    delete process.env.SEARCH_ENGINE;
    await expect(getSearchEngine().searchProducts({ q: 'x' })).rejects.toThrow(/No search engine configured/);
  });

  it('re-reads the variable on every call, so a flip needs no redeploy', () => {
    process.env.SEARCH_ENGINE = 'atlas';
    expect(getSearchEngine()).toBe(atlasSearchService);
    delete process.env.SEARCH_ENGINE;
    expect(getSearchEngine()).not.toBe(atlasSearchService);
  });

  it('both the Atlas engine and the no-engine stub expose the six-method contract', () => {
    // searchService calls exactly these. A missing method is a runtime TypeError
    // on a live storefront, so it is asserted structurally.
    process.env.SEARCH_ENGINE = 'atlas';
    const atlas = getSearchEngine();
    delete process.env.SEARCH_ENGINE;
    const none = getSearchEngine();
    for (const method of CONTRACT) {
      expect(typeof atlas[method]).toBe('function');
      expect(typeof none[method]).toBe('function');
    }
  });
});
