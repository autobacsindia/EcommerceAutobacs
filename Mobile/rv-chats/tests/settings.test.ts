import {
  DEFAULT_SETTINGS, __resetSettingsForTests, bootSettings, getSettings, parseSettings, snapVolume, updateSettings,
  type SettingsBackend,
} from '../src/settings/settings';

/** A fake phone disk that survives "restarts" (resetting the module's memory). */
function fakeDisk(initial: string | null = null) {
  let stored = initial;
  const writes: string[] = [];
  const backend: SettingsBackend = {
    readSync: () => stored,
    write: async (json) => {
      stored = json;
      writes.push(json);
    },
  };
  return { backend, writes, get: () => stored };
}

describe('parseSettings', () => {
  it('gives the defaults for nothing, garbage or the wrong shape', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('"dark"')).toEqual(DEFAULT_SETTINGS);
  });
  it('keeps valid values and repairs bad ones one by one', () => {
    expect(parseSettings(JSON.stringify({ theme: 'dark', sounds: 'yes', volume: 0.33, textSize: 'huge', enterToSend: true }))).toEqual({
      ...DEFAULT_SETTINGS, theme: 'dark', volume: 0.4, enterToSend: true,
    });
  });
  it('default is light, sounds on — the app looks exactly as before', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('light');
    expect(DEFAULT_SETTINGS.sounds).toBe(true);
    expect(DEFAULT_SETTINGS.textSize).toBe('normal');
    expect(DEFAULT_SETTINGS.enterToSend).toBe(false);
  });
});

describe('snapVolume', () => {
  it('snaps to the 20% steps and keeps sound audible', () => {
    expect(snapVolume(0)).toBe(0.2);
    expect(snapVolume(0.5)).toBe(0.4);
    expect(snapVolume(0.95)).toBe(1);
    expect(snapVolume(7)).toBe(1);
    expect(snapVolume(Number.NaN)).toBe(DEFAULT_SETTINGS.volume);
  });
});

describe('saving and loading', () => {
  it('a change is saved and comes back after a restart', async () => {
    const disk = fakeDisk();
    __resetSettingsForTests(disk.backend);
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    await updateSettings({ theme: 'dark', volume: 0.6, textSize: 'large' });
    expect(getSettings()).toMatchObject({ theme: 'dark', volume: 0.6, textSize: 'large' });

    __resetSettingsForTests(disk.backend); // the app restarts
    expect(getSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', volume: 0.6, textSize: 'large' });
  });

  it('colours follow the value at start-up until the next restart', async () => {
    const disk = fakeDisk(JSON.stringify({ theme: 'light' }));
    __resetSettingsForTests(disk.backend);
    expect(bootSettings().theme).toBe('light');
    await updateSettings({ theme: 'dark' });
    expect(getSettings().theme).toBe('dark');
    expect(bootSettings().theme).toBe('light');
    __resetSettingsForTests(disk.backend);
    expect(bootSettings().theme).toBe('dark');
  });

  it('a broken disk never crashes: defaults on read, and the change still applies for this session', async () => {
    __resetSettingsForTests({
      readSync: () => {
        throw new Error('keystore unavailable');
      },
      write: async () => {
        throw new Error('disk full');
      },
    });
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    await expect(updateSettings({ sounds: false })).resolves.toMatchObject({ sounds: false });
    expect(getSettings().sounds).toBe(false);
  });

  it('an invalid patch is repaired before it is saved', async () => {
    const disk = fakeDisk();
    __resetSettingsForTests(disk.backend);
    await updateSettings({ theme: 'purple' as never, volume: 3 });
    expect(JSON.parse(disk.get()!)).toMatchObject({ theme: 'light', volume: 1 });
  });
});

// Bug: "Clear cache" deleted photos still waiting in a draft or an unsent message.
describe('Clear cache keeps files still in use', () => {
  test('sameFile matches file:// and plain paths, and URL-encoded names', () => {
    const { sameFile } = jest.requireActual('../src/settings/device') as typeof import('../src/settings/device');
    expect(sameFile('file:///data/cache/ImagePicker/a%20b.jpg', '/data/cache/ImagePicker/a b.jpg')).toBe(true);
    expect(sameFile('file:///data/cache/x.jpg', 'file:///data/cache/y.jpg')).toBe(false);
  });
});
