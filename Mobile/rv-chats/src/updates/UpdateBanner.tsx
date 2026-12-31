/**
 * A new version was downloaded over the air: one tap to use it now.
 *
 * It takes its own space in the page, under the header of the tabs.
 * It must never float over a screen: it used to, and covered buttons at the
 * bottom of forms ("Save the check"). It is not shown on the screens opened
 * from the tabs, where a restart could lose what somebody is typing. Whoever
 * never taps it gets the new version the next time the app starts.
 */
import { View } from 'react-native';
import { useOverLock } from '../calls/nativeCalls';
import { colors, font } from '../theme';
import { Pressable, Text } from '../ui/selectable';
import { useOtaUpdate } from './useOtaUpdate';

export function UpdateBanner() {
  const { ready, restart } = useOtaUpdate();
  // Above the lock screen (a call answered there) nothing else is offered.
  const overLock = useOverLock();
  if (!ready || overLock) return null;
  return (
    <View
      style={{
        marginHorizontal: 14, marginVertical: 6, paddingLeft: 14, backgroundColor: colors.cam, borderRadius: 14,
        flexDirection: 'row', alignItems: 'center', gap: 4,
      }}
    >
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: colors.white, flex: 1, paddingVertical: 10 }}>A new version of the app is ready.</Text>
      <Pressable onPress={restart} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 }}>
        <Text style={{ fontFamily: font.bold, fontSize: 14, color: colors.greenOnDark }}>Restart now</Text>
      </Pressable>
    </View>
  );
}
