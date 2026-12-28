/**
 * Alarm tone: keep the built-in tone, or pick a song on the phone and choose
 * which 10 seconds ring. The cut clip stays on the phone (app files only).
 *
 *   1. Choose a song   (audio, or a video's sound, from the phone)
 *   2. Where it starts (tap the bar, or −10 s / −1 s / +1 s / +10 s)
 *   3. Play these 10 seconds → Use as my alarm
 *
 * Android only: an iPhone keeps the built-in tone.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import AlarmTone from '../modules/alarm-tone';
import { useAlarms } from '../src/alarms/AlarmProvider';
import { ALARM_VIBRATION, testRing } from '../src/alarms/native';
import { applyBuiltIn, applySong, clampStart, CLIP_MS, maxStart, mmss, savedTone, toneSupported, type SavedTone } from '../src/alarms/tone';
import { onTrip } from '../src/settings/lockRules';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

type Song = { uri: string; name: string; durationMs: number };

function AlarmToneScreenContent() {
  const { resync } = useAlarms();
  const [current, setCurrent] = useState<SavedTone | null>(null);
  const [song, setSong] = useState<Song | null>(null);
  const [start, setStart] = useState(0);
  const [barW, setBarW] = useState(1);
  const [busy, setBusy] = useState<'pick' | 'save' | 'reset' | null>(null);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => {
    void savedTone().then(setCurrent);
    return () => void AlarmTone?.stopPreview().catch(() => {});
  }, []);

  // The preview stops itself after 10 seconds.
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setPlaying(false), CLIP_MS);
    return () => clearTimeout(t);
  }, [playing]);

  if (!toneSupported()) {
    return (
      <Screen>
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">Alarm tone</T>
          <T kind="small">Choosing your own tone works in the Android app (newest version). This phone uses the built-in alarm tone.</T>
        </Card>
      </Screen>
    );
  }

  const stopPreview = async () => {
    await AlarmTone?.stopPreview().catch(() => {});
    setPlaying(false);
  };

  const pick = async () => {
    setMsg(null);
    await stopPreview();
    setBusy('pick');
    try {
      const res = await onTrip(() => DocumentPicker.getDocumentAsync({ type: ['audio/*', 'video/*'], copyToCacheDirectory: true, multiple: false }));
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      const durationMs = await AlarmTone!.durationMs(a.uri);
      if (!(durationMs > 0)) throw new Error('This file has no sound the phone can play. Pick another song.');
      setSong({ uri: a.uri, name: a.name.replace(/\.[^.]+$/, ''), durationMs });
      // A song's first seconds are often quiet: start a little in when it is long enough.
      setStart(clampStart(durationMs > 60_000 ? 30_000 : 0, durationMs));
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not open that file.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const move = (deltaMs: number) => {
    if (!song) return;
    setStart((s) => clampStart(s + deltaMs, song.durationMs));
    if (playing) void stopPreview();
  };

  const preview = async () => {
    if (!song) return;
    if (playing) return void stopPreview();
    try {
      await AlarmTone!.preview(song.uri, start, CLIP_MS);
      setPlaying(true);
    } catch {
      setMsg({ text: 'Could not play this song.', bad: true });
    }
  };

  const save = async () => {
    if (!song) return;
    await stopPreview();
    setBusy('save');
    setMsg(null);
    try {
      const t = await applySong(song.uri, song.name, start, ALARM_VIBRATION);
      setCurrent(t);
      setSong(null);
      resync(); // set every alarm again, with the new tone
      setMsg({ text: 'Saved. Your alarms will ring with this tone. Tap "Play a test alarm" to hear it.' });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not save this tone.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setBusy('reset');
    try {
      await applyBuiltIn(ALARM_VIBRATION);
      setCurrent(null);
      resync();
      setMsg({ text: 'Back to the built-in alarm tone.' });
    } catch {
      setMsg({ text: 'Could not change the tone. Try again.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const last = song ? maxStart(song.durationMs) : 0;
  const fill = song && last > 0 ? start / last : 0;

  return (
    <Screen>
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">Alarm tone</T>
        <T kind="small">{current ? `Now: ${current.songName}, from ${mmss(current.startMs)} (10 seconds)` : 'Now: the built-in alarm tone'}</T>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Play a test alarm" icon="volume-high-outline" onPress={() => void testRing()} style={{ flex: 1 }} />
          {current ? <Button label="Use built-in" icon="refresh-outline" loading={busy === 'reset'} onPress={() => void reset()} style={{ flex: 1 }} /> : null}
        </View>
      </Card>

      <Card style={{ gap: spacing.md }}>
        <T kind="label">Use a song from your phone</T>
        <T kind="small">Pick any song (or a video with sound). Choose where the 10 seconds start, listen, then save. The song stays on your phone.</T>
        <Button label={song ? 'Choose another song' : 'Choose a song'} icon="musical-notes-outline" loading={busy === 'pick'} onPress={() => void pick()} />

        {song ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold" numberOfLines={1}>
              {song.name}
            </T>
            <T kind="small">
              Rings from {mmss(start)} to {mmss(Math.min(song.durationMs, start + CLIP_MS))} · song is {mmss(song.durationMs)} long
            </T>
            <Pressable
              accessibilityRole="adjustable"
              accessibilityLabel={`Start at ${mmss(start)}`}
              onLayout={(e) => setBarW(Math.max(1, e.nativeEvent.layout.width))}
              onPress={(e) => {
                setStart(clampStart((e.nativeEvent.locationX / barW) * last, song.durationMs));
                if (playing) void stopPreview();
              }}
              style={{ height: 36, justifyContent: 'center' }}
            >
              <View style={{ height: 8, borderRadius: radius.pill, backgroundColor: colors.line, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(fill * 100)}%`, height: 8, backgroundColor: colors.green }} />
              </View>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: spacing.xs }}>
              {[-10_000, -1_000, 1_000, 10_000].map((d) => (
                <Button key={d} label={`${d > 0 ? '+' : '−'}${Math.abs(d) / 1000}s`} onPress={() => move(d)} style={{ flex: 1 }} />
              ))}
            </View>
            <Button label={playing ? 'Stop' : 'Play these 10 seconds'} icon={playing ? 'stop-outline' : 'play-outline'} onPress={() => void preview()} />
            <Button label="Use as my alarm" variant="primary" icon="checkmark" loading={busy === 'save'} onPress={() => void save()} />
          </View>
        ) : null}
        {msg ? (
          <T kind="small" style={{ color: msg.bad ? colors.bad : colors.green }}>
            {msg.text}
          </T>
        ) : null}
      </Card>
    </Screen>
  );
}

/** Feature switch "Alarms" (Developer head, staff panel → Feature switches). */
export default function AlarmToneScreen() {
  return <FeatureScreen feature="alarm" name="Alarms"><AlarmToneScreenContent /></FeatureScreen>;
}
