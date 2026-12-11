// The phone-only (arm64) build switch: plugins/withAndroidAbis.js
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { abisFrom, setAbis } = require('../plugins/withAndroidAbis');

describe('withAndroidAbis', () => {
  it('builds arm64 only by default', () => {
    expect(abisFrom({})).toBe('arm64-v8a');
    expect(abisFrom({ ANDROID_ABIS: '  ' })).toBe('arm64-v8a');
  });
  it('takes a valid override, and refuses a typo instead of building something else', () => {
    expect(abisFrom({ ANDROID_ABIS: 'arm64-v8a, x86_64' })).toBe('arm64-v8a,x86_64');
    expect(() => abisFrom({ ANDROID_ABIS: 'arm64' })).toThrow(/unknown ABI/);
  });
  it('replaces the template value rather than adding a second one', () => {
    const props = [
      { type: 'comment', value: 'x' },
      { type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
      { type: 'property', key: 'newArchEnabled', value: 'true' },
    ];
    const out = setAbis(props, 'arm64-v8a');
    expect(out.filter((p: { key?: string }) => p.key === 'reactNativeArchitectures')).toEqual([
      { type: 'property', key: 'reactNativeArchitectures', value: 'arm64-v8a' },
    ]);
    expect(out).toHaveLength(3);
  });
});
