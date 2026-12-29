/**
 * The alarm channel on Android follows Settings: a quieter volume or
 * vibration off makes a new channel (Android fixes both when a channel is
 * made) and removes the old alarm channels, and alarms are scheduled on it.
 */
const mockFiles = new Map<string, unknown>();
jest.mock('../src/punch/storage', () => ({
  fileStore: {
    read: jest.fn(async (k: string) => mockFiles.get(k) ?? null),
    write: jest.fn(async (k: string, v: unknown) => void mockFiles.set(k, v)),
  },
}));
jest.mock('../modules/alarm-tone', () => ({ __esModule: true, default: { setChannel: jest.fn(async () => true) } }));
jest.mock('../src/alarms/quietCopy', () => ({ clipAtVolume: jest.fn(async (uri: string, v: number) => (v === 100 ? uri : `${uri}@${v}`)) }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const mockChannels = new Map<string, Record<string, unknown>>();
const mockN = {
  AndroidImportance: { MAX: 5 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  AndroidAudioUsage: { ALARM: 4 },
  AndroidAudioContentType: { SONIFICATION: 4 },
  AndroidNotificationPriority: { MAX: 'max' },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getNotificationChannelAsync: jest.fn(async (id: string) => mockChannels.get(id) ?? null),
  setNotificationChannelAsync: jest.fn(async (id: string, c: Record<string, unknown>) => void mockChannels.set(id, { id, ...c })),
  getNotificationChannelsAsync: jest.fn(async () => [...mockChannels.values()]),
  deleteNotificationChannelAsync: jest.fn(async (id: string) => void mockChannels.delete(id)),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  scheduleNotificationAsync: jest.fn(async () => 'x'),
};
jest.mock('../src/push/push', () => ({ notifications: () => mockN }));

import mockTone from '../modules/alarm-tone';
import { ensureAlarmChannel, scheduleRings } from '../src/alarms/native';
import { settingsStore } from '../src/settings';

beforeEach(() => {
  mockChannels.clear();
  jest.clearAllMocks();
});

test('untouched settings: the original channel with the original tone', async () => {
  expect(await ensureAlarmChannel()).toBe('attendance-alarm');
  expect(mockChannels.get('attendance-alarm')).toMatchObject({ sound: 'alarm.wav', enableVibrate: true });
});

test('a lower volume moves alarms to a quieter channel and removes the old one', async () => {
  mockChannels.set('attendance-alarm', { id: 'attendance-alarm' });
  await settingsStore.update({ volume: 50, vibration: false });
  expect(await ensureAlarmChannel()).toBe('attendance-alarm-v50-novib');
  expect(mockChannels.get('attendance-alarm-v50-novib')).toMatchObject({ sound: 'alarm_50.wav', enableVibrate: false });
  expect(mockChannels.has('attendance-alarm')).toBe(false);

  await scheduleRings([{ id: 'alarm-clock_in-1', kind: 'clock_in', at: new Date(Date.now() + 60_000), title: 't', body: 'b' } as never]);
  const call = mockN.scheduleNotificationAsync.mock.calls[0] as unknown as [{ trigger: { channelId: string }; content: { sound: unknown; vibrate?: unknown } }];
  expect(call[0].trigger.channelId).toBe('attendance-alarm-v50-novib');
  expect(call[0].content.sound).toBe('alarm_50.wav');
  expect(call[0].content.vibrate).toBeUndefined();
});

test('sound off: a silent channel that vibrates', async () => {
  await settingsStore.update({ sound: false, vibration: false });
  expect(await ensureAlarmChannel()).toBe('attendance-alarm-silent');
  expect(mockChannels.get('attendance-alarm-silent')).toMatchObject({ sound: null, enableVibrate: true });
});

test('dragging the slider quickly ends with one channel: the last step, with every alarm on it', async () => {
  await settingsStore.update({ sound: true, vibration: true, volume: 100 });
  await ensureAlarmChannel();
  // The first step is slow to make; the next ones must not be removed by it when it finishes.
  mockN.setNotificationChannelAsync.mockImplementationOnce(async (id, c) => {
    await new Promise((r) => setTimeout(r, 20));
    mockChannels.set(id, { id, ...c });
  });
  const ring = [{ id: 'alarm-clock_in-1', kind: 'clock_in', at: new Date(Date.now() + 60_000), title: 't', body: 'b' } as never];
  const runs: Promise<number>[] = [];
  for (const volume of [75, 50, 25] as const) {
    await settingsStore.update({ volume });
    runs.push(scheduleRings(ring));
    await Promise.resolve();
  }
  await Promise.all(runs);
  expect([...mockChannels.keys()]).toEqual(['attendance-alarm-v25']);
  const calls = mockN.scheduleNotificationAsync.mock.calls as unknown as [{ trigger: { channelId: string } }][];
  expect(calls.at(-1)![0].trigger.channelId).toBe('attendance-alarm-v25');
});

test('a picked song: a lower volume rings the quieter copy of the song', async () => {
  jest.resetModules();
  mockFiles.set('alarm-tone.v1', { channelId: 'attendance-alarm-17', clipUri: 'file:///tone.wav', songName: 'S', startMs: 0 });
  const native = jest.requireActual<typeof import('../src/alarms/native')>('../src/alarms/native');
  const tone = jest.requireMock<{ default: NonNullable<typeof mockTone> }>('../modules/alarm-tone').default;
  expect(await native.ensureAlarmChannel()).toBe('attendance-alarm-17-v25');
  expect(tone.setChannel).toHaveBeenCalledWith('attendance-alarm-17-v25', 'Attendance alarms', 'file:///tone.wav@25', expect.any(Array), []);
});
