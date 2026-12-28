/**
 * The friendly "nothing here yet" panel used by every list: a soft green icon
 * that gently pops in, a short title, one helpful line and, when there is an
 * obvious next step, a button. Same look on Chats, Calls, Mentions and Search.
 */
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { tapHaptic } from '../chat/haptics';
import { colors, font, radius, spacing } from '../theme';
import type { IconName } from './index';
import { Pressable, Text } from './selectable';

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: IconName;
  title: string;
  text?: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <Animated.View entering={FadeIn.duration(220)} style={styles.wrap}>
      <Animated.View entering={ZoomIn.springify().damping(14)} style={styles.icon}>
        <Ionicons name={icon} size={30} color={colors.green} />
      </Animated.View>
      <Text style={styles.title} accessibilityRole="header">{title}</Text>
      {text ? <Text style={styles.text}>{text}</Text> : null}
      {action ? (
        <Pressable
          onPress={() => {
            tapHaptic();
            action.onPress();
          }}
          style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{action.label}</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
  icon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
  title: { fontFamily: font.heading, fontSize: 16, color: colors.ink, textAlign: 'center' },
  text: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: 'center', maxWidth: 300 },
  button: { marginTop: spacing.sm, backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 20, paddingVertical: 10 },
  buttonText: { fontFamily: font.bold, fontSize: 14, color: colors.white },
});
