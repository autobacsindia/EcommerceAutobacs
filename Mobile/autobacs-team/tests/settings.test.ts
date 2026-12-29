/**
 * Settings saved on the phone: defaults, saving and loading (also after a
 * restart and from a broken file), the "alarms always ring or buzz" rule, the
 * alarm channel each mix of settings uses, pop-up groups, and the theme switch.
 */
import type { JsonStore } from '../src/punch/queue';
import {
  alarmChannelSpec,
  DEFAULT_SETTINGS,
  keepAlarmAudible,
  parseSettings,
  popupAllowed,
  popupGroupFor,
  resolveScheme,
  snapVolume,
  textScale,
} from '../src/settings/model';
import { createSettingsStore, SETTINGS_KEY } from '../src/settings/store';
import { applyTheme, colors, currentTheme, darkColors, LARGE_TEXT_SCALE, lightColors, themed, type } from '../src/theme';

function memoryStore(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const store: JsonStore = {
    read: jest.fn(async (k: string) => (data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : null)) as JsonStore['read'],
    write: jest.fn(async (k: string, v: unknown) => void data.set(k, JSON.parse(JSON.stringify(v)))),
  };
  return { store, data };
}

describe('saving and loading settings', () => {
  test('a new phone gets the defaults: Light, normal text, sound and vibration on, full volume', async () => {
    const s = await createSettingsStore(memoryStore().store).load();
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.appearance).toBe('light');
  });

  test('a change is saved and is still there after a restart', async () => {
    const { store, data } = memoryStore();
    const first = createSettingsStore(store);
    await first.update({ appearance: 'dark', textSize: 'large', volume: 50 });
    expect(data.get(SETTINGS_KEY)).toMatchObject({ appearance: 'dark', textSize: 'large', volume: 50 });

    const afterRestart = await createSettingsStore(store).load();
    expect(afterRestart).toMatchObject({ appearance: 'dark', textSize: 'large', volume: 50, sound: true });
  });

  test('screens see the change at once and listeners are told', async () => {
    const s = createSettingsStore(memoryStore().store);
    const heard = jest.fn();
    const off = s.subscribe(heard);
    await s.update({ vibration: false });
    expect(s.get().vibration).toBe(false);
    expect(heard).toHaveBeenCalled();
    const calls = heard.mock.calls.length;
    off();
    await s.update({ vibration: true });
    expect(heard).toHaveBeenCalledTimes(calls);
  });

  test('changing one group of pop-ups keeps the others', async () => {
    const s = createSettingsStore(memoryStore().store);
    await s.update({ popups: { ...DEFAULT_SETTINGS.popups, pay: false } });
    expect(s.get().popups).toEqual({ leave: true, pay: false, team: true, calendar: true, tasks: true });
  });

  test('a broken or unreadable file falls back to the defaults instead of crashing', async () => {
    const broken = createSettingsStore({ read: async () => { throw new Error('bad json'); }, write: async () => {} });
    expect(await broken.load()).toEqual(DEFAULT_SETTINGS);
    const junk = createSettingsStore(memoryStore({ [SETTINGS_KEY]: 'not an object' }).store);
    expect(await junk.load()).toEqual(DEFAULT_SETTINGS);
  });

  test('the file is read once, however many screens ask', async () => {
    const { store } = memoryStore();
    const s = createSettingsStore(store);
    await Promise.all([s.load(), s.load(), s.load()]);
    expect(store.read).toHaveBeenCalledTimes(1);
  });
});

describe('reading a saved file back', () => {
  test('unknown values are replaced by defaults; known ones kept', () => {
    const s = parseSettings({ appearance: 'purple', textSize: 'large', volume: 'loud', sound: 'yes', popups: { leave: false, extra: 1 } });
    expect(s).toEqual({ ...DEFAULT_SETTINGS, textSize: 'large', popups: { ...DEFAULT_SETTINGS.popups, leave: false } });
  });

  test('a volume from an older or edited file snaps to the nearest step', () => {
    expect(snapVolume(60)).toBe(50);
    expect(snapVolume(90)).toBe(100);
    expect(snapVolume(-5)).toBe(25);
    expect(snapVolume(NaN)).toBe(100);
  });

  test('a file with sound AND vibration off is read with vibration back on', () => {
    expect(parseSettings({ sound: false, vibration: false })).toMatchObject({ sound: false, vibration: true });
  });
});

describe('alarms always ring or vibrate', () => {
  test('turning sound off while vibration is off turns vibration back on', () => {
    expect(keepAlarmAudible({ ...DEFAULT_SETTINGS, sound: false, vibration: false }, 'sound')).toMatchObject({ sound: false, vibration: true });
  });
  test('turning vibration off while sound is off turns sound back on', () => {
    expect(keepAlarmAudible({ ...DEFAULT_SETTINGS, sound: false, vibration: false }, 'vibration')).toMatchObject({ sound: true, vibration: false });
  });
  test('one of them off is fine', () => {
    const s = { ...DEFAULT_SETTINGS, vibration: false };
    expect(keepAlarmAudible(s, 'vibration')).toBe(s);
  });
});

describe('which alarm channel the settings use', () => {
  test('untouched settings keep the original channel and tone, so nothing changes for anyone', () => {
    expect(alarmChannelSpec(DEFAULT_SETTINGS, null)).toEqual({ id: 'attendance-alarm', sound: 'alarm.wav', vibration: true, song: false });
  });
  test('a lower volume uses the quieter copy of the tone on its own channel', () => {
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, volume: 50 }, null)).toEqual({ id: 'attendance-alarm-v50', sound: 'alarm_50.wav', vibration: true, song: false });
  });
  test('vibration off gets its own channel', () => {
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, volume: 25, vibration: false }, null).id).toBe('attendance-alarm-v25-novib');
  });
  test('sound off: a silent channel that still vibrates', () => {
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, sound: false, vibration: false }, null)).toEqual({ id: 'attendance-alarm-silent', sound: null, vibration: true, song: false });
  });
  test('a picked song keeps its channel; vibration off makes a sibling channel', () => {
    expect(alarmChannelSpec(DEFAULT_SETTINGS, 'attendance-alarm-17')).toEqual({ id: 'attendance-alarm-17', sound: null, vibration: true, song: true, songVolume: 100 });
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, vibration: false }, 'attendance-alarm-17').id).toBe('attendance-alarm-17-novib');
  });
  test('a picked song follows the volume too, on its own channel', () => {
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, volume: 50 }, 'attendance-alarm-17')).toMatchObject({ id: 'attendance-alarm-17-v50', song: true, songVolume: 50 });
    expect(alarmChannelSpec({ ...DEFAULT_SETTINGS, volume: 25, vibration: false }, 'attendance-alarm-17').id).toBe('attendance-alarm-17-v25-novib');
  });
  test('every mix has a different channel id (Android fixes sound and vibration per channel)', () => {
    const ids = new Set<string>();
    for (const sound of [true, false]) for (const vibration of [true, false]) for (const volume of [25, 50, 75, 100] as const) {
      if (!sound && !vibration) continue;
      ids.add(`${sound}|${vibration}|${volume}:${alarmChannelSpec({ sound, vibration, volume }, null).id}`);
    }
    const byId = new Map<string, string[]>();
    for (const k of ids) {
      const [mix, id] = k.split(':');
      byId.set(id, [...(byId.get(id) ?? []), mix]);
    }
    // Only the silent channel is shared (volume does not matter without sound).
    for (const [id, mixes] of byId) if (id !== 'attendance-alarm-silent') expect(mixes).toHaveLength(1);
  });
});

describe('pop-ups while the app is open', () => {
  test('messages map to their group by screen', () => {
    expect(popupGroupFor('/leave')).toBe('leave');
    expect(popupGroupFor('/payslips')).toBe('pay');
    expect(popupGroupFor('/tasks/0123456789abcdef01234567')).toBe('tasks');
    expect(popupGroupFor('/?moved=tasks')).toBeNull();
    expect(popupGroupFor(42)).toBeNull();
  });
  test('a switched-off group does not pop up; others and unknown messages do', () => {
    const s = { ...DEFAULT_SETTINGS, popups: { ...DEFAULT_SETTINGS.popups, pay: false } };
    expect(popupAllowed(s, { path: '/payslips' })).toBe(false);
    expect(popupAllowed(s, { path: '/leave' })).toBe(true);
    expect(popupAllowed(s, {})).toBe(true);
    expect(popupAllowed(s, null)).toBe(true);
  });
  test('attendance alarms always pop up', () => {
    const allOff = { ...DEFAULT_SETTINGS, popups: { leave: false, pay: false, team: false, calendar: false, tasks: false } };
    expect(popupAllowed(allOff, { alarm: 'true', path: '/alarm?kind=clock_in' })).toBe(true);
  });
});

describe('theme switch', () => {
  afterEach(() => applyTheme('light', 1));

  test('"Same as phone" follows the phone; light if the phone does not say', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('light', 'dark')).toBe('light');
  });

  test('the app starts light', () => {
    expect(currentTheme().scheme).toBe('light');
    expect(colors.bg).toBe(lightColors.bg);
  });

  test('dark switches every colour token and the text styles, and back again', () => {
    applyTheme('dark');
    expect(currentTheme().scheme).toBe('dark');
    for (const k of Object.keys(darkColors) as (keyof typeof darkColors)[]) expect(colors[k]).toBe(darkColors[k]);
    expect(type.body.color).toBe(darkColors.ink2);
    applyTheme('light');
    expect(colors).toEqual(lightColors);
    expect(type.body.color).toBe(lightColors.ink2);
  });

  test('dark mode really is dark: page and cards dark, text light, white stays white on green', () => {
    expect(darkColors.bg).not.toBe(lightColors.bg);
    expect(darkColors.card).not.toBe(lightColors.card);
    expect(darkColors.ink).not.toBe(lightColors.ink);
    expect(darkColors.white).toBe('#ffffff');
  });

  test('style sheets made with themed() are rebuilt in the new colours', () => {
    const sheet = themed(() => ({ box: { backgroundColor: colors.card, borderColor: colors.line } }));
    expect(sheet.box.backgroundColor).toBe(lightColors.card);
    applyTheme('dark');
    expect(sheet.box).toEqual({ backgroundColor: darkColors.card, borderColor: darkColors.line });
  });

  test('large text scales every text style', () => {
    expect(textScale('large')).toBe(LARGE_TEXT_SCALE);
    expect(textScale('normal')).toBe(1);
    const normal = type.body.fontSize;
    applyTheme('light', textScale('large'));
    expect(type.body.fontSize).toBeGreaterThan(normal);
    expect(type.h1.fontSize).toBeGreaterThan(20);
  });
});
