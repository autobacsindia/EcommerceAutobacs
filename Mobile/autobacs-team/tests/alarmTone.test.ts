/**
 * Picking an alarm tone: which 10 seconds of a song may be chosen, and that a
 * new tone always gets a new channel (Android fixes a channel's sound when it
 * is made) while the old channel is removed.
 */
const mockStore = new Map<string, unknown>(); // read lazily, after it is set up
jest.mock('../src/punch/storage', () => ({
  fileStore: {
    read: jest.fn(async (k: string) => mockStore.get(k) ?? null),
    write: jest.fn(async (k: string, v: unknown) => void mockStore.set(k, v)),
  },
}));
jest.mock('../modules/alarm-tone', () => ({
  __esModule: true,
  default: {
    durationMs: jest.fn(),
    preview: jest.fn(),
    stopPreview: jest.fn(),
    makeClip: jest.fn(async () => 'file:///data/alarm-tones/tone-1.wav'),
    setChannel: jest.fn(async () => true),
  },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import mockNative from '../modules/alarm-tone';
import { alarmChannelId, applyBuiltIn, applySong, clampStart, DEFAULT_CHANNEL, maxStart, mmss } from '../src/alarms/tone';

describe('choosing the 10 seconds', () => {
  test('the start stays inside the song and leaves a full 10 seconds', () => {
    expect(maxStart(200_000)).toBe(190_000);
    expect(clampStart(195_000, 200_000)).toBe(190_000);
    expect(clampStart(-5_000, 200_000)).toBe(0);
    expect(clampStart(45_400, 200_000)).toBe(45_000);
  });
  test('a song shorter than 10 seconds starts at 0', () => {
    expect(maxStart(6_000)).toBe(0);
    expect(clampStart(3_000, 6_000)).toBe(0);
  });
  test('times read like a clock', () => {
    expect(mmss(65_000)).toBe('1:05');
    expect(mmss(0)).toBe('0:00');
  });
});

describe('saving a tone', () => {
  test('a song gets its own new channel and the old ones are removed; built-in brings the first channel back', async () => {
    expect(await alarmChannelId()).toBe(DEFAULT_CHANNEL);
    const vib = [0, 900];
    const a = await applySong('file:///cache/song.mp3', 'My song', 30_000, vib);
    expect(mockNative!.makeClip).toHaveBeenCalledWith('file:///cache/song.mp3', 30_000, 10_000);
    expect(a.channelId).not.toBe(DEFAULT_CHANNEL);
    expect(mockNative!.setChannel).toHaveBeenLastCalledWith(a.channelId, 'Attendance alarms', 'file:///data/alarm-tones/tone-1.wav', vib, [DEFAULT_CHANNEL]);
    expect(await alarmChannelId()).toBe(a.channelId);

    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    const b = await applySong('file:///cache/other.mp3', 'Other', 0, vib);
    expect(b.channelId).not.toBe(a.channelId);
    expect(mockNative!.setChannel).toHaveBeenLastCalledWith(b.channelId, 'Attendance alarms', expect.any(String), vib, [DEFAULT_CHANNEL, a.channelId]);

    await applyBuiltIn(vib);
    expect(mockNative!.setChannel).toHaveBeenLastCalledWith(DEFAULT_CHANNEL, 'Attendance alarms', null, vib, [b.channelId]);
    expect(await alarmChannelId()).toBe(DEFAULT_CHANNEL);
  });
});
