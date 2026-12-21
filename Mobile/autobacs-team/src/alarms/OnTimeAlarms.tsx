/**
 * "Alarms may ring late" — shown on Today and Me while Android's "Alarms &
 * reminders" switch is off for this app (the default on Android 14+). One tap
 * opens the switch; on return the alarms are set again so they ring on time.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { useAlarms } from './AlarmProvider';
import { askExactAlarms, exactAlarmStatus } from './native';
import { useFeature } from '../featureFlags';

export function useExactAlarms(): { denied: boolean; ask: () => Promise<void> } {
  const { resync } = useAlarms();
  const [denied, setDenied] = useState(false);
  const check = useCallback(async () => setDenied((await exactAlarmStatus()) === 'denied'), []);
  useEffect(() => {
    void exactAlarmStatus().then((s) => setDenied(s === 'denied'));
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => sub.remove();
  }, [check]);
  const ask = useCallback(async () => {
    await askExactAlarms();
    await check();
    resync(); // set every alarm again, now as an on-time alarm
  }, [check, resync]);
  return { denied, ask };
}

export function OnTimeAlarmsBanner() {
  const { denied, ask } = useExactAlarms();
  const alarmOn = useFeature('alarm');
  if (!denied || !alarmOn) return null;
  return (
    <Card style={{ gap: spacing.sm, borderColor: colors.warn, borderWidth: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name="alarm-outline" size={18} color={colors.warn} />
        <T kind="label">Alarms may ring late</T>
      </View>
      <T kind="small">
        This phone has &quot;Alarms &amp; reminders&quot; turned off for the app, so the break-over and clock-out alarms can come
        late or not at all. Turn it on once.
      </T>
      <Button label="Turn on alarms" icon="alarm-outline" onPress={() => void ask()} />
    </Card>
  );
}
