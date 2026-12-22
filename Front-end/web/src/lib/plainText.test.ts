import { decodeTextEntities } from './plainText';

describe('decodeTextEntities', () => {
  test.each([
    ['plug-&amp;-play fit', 'plug-&-play fit'],
    ['3&quot; light, driver&#39;s side', '3" light, driver\'s side'],
    ['superior brightness,&nbsp;perfect fit', 'superior brightness, perfect fit'],
    ['Red & Smoked', 'Red & Smoked'],
    ['&amp;lt;b&amp;gt;', '&lt;b&gt;'],
  ])('%s', (input, expected) => {
    expect(decodeTextEntities(input)).toBe(expected);
  });

  test('empty values become an empty string', () => {
    expect(decodeTextEntities(undefined)).toBe('');
    expect(decodeTextEntities(null)).toBe('');
  });
});
