/** Settings: what is saved on the phone, how it loads back, and which look the app starts in. */
jest.mock('expo-secure-store', () => {
  const data: Record<string, string> = {};
  return {
    __data: data,
    getItem: jest.fn((k: string) => data[k] ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => { data[k] = v; }),
  };
});

import { DEFAULT_PREFS, needsRestart, parsePrefs, resolveScheme, serializePrefs } from '../src/settings/prefs';
import { PREFS_KEY } from '../src/settings/storage';

const mockSecure = jest.requireMock('expo-secure-store') as {
  __data: Record<string, string>; getItem: jest.Mock; setItemAsync: jest.Mock;
};
const mockStore = mockSecure.__data;

beforeEach(() => {
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  jest.clearAllMocks();
});

describe('reading what was saved', () => {
  it('starts light, with sound, vibration and normal text, when nothing was saved', () => {
    expect(parsePrefs(null)).toEqual({ theme: 'light', sound: true, vibrate: true, textSize: 'normal', appLock: false });
  });

  it('falls back to the defaults on broken or foreign data instead of crashing', () => {
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('"dark"')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('null')).toEqual(DEFAULT_PREFS);
  });

  it('keeps every valid choice and replaces only the bad ones', () => {
    expect(parsePrefs(JSON.stringify({ theme: 'dark', sound: false, vibrate: 'yes', textSize: 'huge' })))
      .toEqual({ theme: 'dark', sound: false, vibrate: true, textSize: 'normal', appLock: false });
  });

  it('round-trips through what is written', () => {
    const p = { theme: 'system', sound: false, vibrate: false, textSize: 'large', appLock: true } as const;
    expect(parsePrefs(serializePrefs(p))).toEqual(p);
  });
});

describe('which look', () => {
  it('"Same as phone" follows the phone, and an unknown phone setting means light', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('light', 'dark')).toBe('light');
  });

  it('restarts only when the colours or the text size really change', () => {
    const base = { ...DEFAULT_PREFS };
    expect(needsRestart(base, { ...base, theme: 'dark' }, 'light')).toBe(true);
    expect(needsRestart(base, { ...base, theme: 'system' }, 'light')).toBe(false); // still light
    expect(needsRestart(base, { ...base, theme: 'system' }, 'dark')).toBe(true);
    expect(needsRestart(base, { ...base, textSize: 'large' }, null)).toBe(true);
    expect(needsRestart(base, { ...base, sound: false, vibrate: false }, null)).toBe(false);
  });
});

describe('saving on the phone', () => {
  it('loads what was saved before the app restarted', () => {
    mockStore[PREFS_KEY] = serializePrefs({ ...DEFAULT_PREFS, theme: 'dark', sound: false });
    jest.isolateModules(() => {
      const { getPrefs } = require('../src/settings/store');
      expect(getPrefs()).toMatchObject({ theme: 'dark', sound: false });
    });
  });

  it('saves a change, then tells every screen', async () => {
    await jest.isolateModules(async () => {
      const { setPrefs, getPrefs } = require('../src/settings/store');
      const next = await setPrefs({ vibrate: false });
      expect(next.vibrate).toBe(false);
      expect(getPrefs().vibrate).toBe(false);
      expect(JSON.parse(mockStore[PREFS_KEY])).toMatchObject({ vibrate: false, theme: 'light' });
    });
  });

  it('changes nothing when the phone refuses to save', async () => {
    mockSecure.setItemAsync.mockRejectedValueOnce(new Error('keystore locked'));
    await jest.isolateModules(async () => {
      const { setPrefs, getPrefs } = require('../src/settings/store');
      await expect(setPrefs({ sound: false })).rejects.toThrow('keystore locked');
      expect(getPrefs().sound).toBe(true);
    });
  });

  it('starts with the defaults when the phone storage itself throws', () => {
    mockSecure.getItem.mockImplementationOnce(() => { throw new Error('no keystore'); });
    jest.isolateModules(() => {
      const { getPrefs } = require('../src/settings/store');
      expect(getPrefs()).toEqual(DEFAULT_PREFS);
    });
  });
});

describe('the theme the app starts in', () => {
  const load = (phone: 'light' | 'dark' | null = 'light') => {
    let theme: typeof import('../src/theme') | undefined;
    jest.isolateModules(() => {
      // The isolated registry has its own react-native: set the phone's look on that one.
      jest.spyOn(require('react-native').Appearance, 'getColorScheme').mockReturnValue(phone);
      theme = require('../src/theme');
    });
    return theme!;
  };

  it('is the light website look by default', () => {
    const t = load();
    expect(t.scheme).toBe('light');
    expect(t.colors.bg).toBe(t.PALETTES.light.page);
    expect(t.colors.card).toBe('#ffffff');
    expect(t.statusBarStyle).toBe('dark');
  });

  it('switches every colour to the dark set when Dark is saved', () => {
    mockStore[PREFS_KEY] = serializePrefs({ ...DEFAULT_PREFS, theme: 'dark' });
    const t = load();
    expect(t.scheme).toBe('dark');
    expect(t.colors.bg).toBe(t.PALETTES.dark.page);
    expect(t.colors.card).toBe(t.PALETTES.dark.surface);
    expect(t.type.body.color).toBe(t.PALETTES.dark.ink2);
    expect(t.statusBarStyle).toBe('light');
    // Text on green buttons stays white in both looks.
    expect(t.colors.onPrimary).toBe('#ffffff');
  });

  it('follows a dark phone when "Same as phone" is saved', () => {
    mockStore[PREFS_KEY] = serializePrefs({ ...DEFAULT_PREFS, theme: 'system' });
    expect(load('dark').scheme).toBe('dark');
    expect(load(null).scheme).toBe('light');
  });

  it('gives both looks the same colour names, so no screen is left without one', () => {
    const t = load();
    expect(Object.keys(t.PALETTES.dark).sort()).toEqual(Object.keys(t.PALETTES.light).sort());
  });

  it('makes text bigger with Large text', () => {
    const normal = load().type.body.fontSize;
    mockStore[PREFS_KEY] = serializePrefs({ ...DEFAULT_PREFS, textSize: 'large' });
    const large = load().type.body;
    expect(large.fontSize).toBeGreaterThan(normal);
    expect(large.lineHeight).toBeGreaterThan(21);
  });
});
