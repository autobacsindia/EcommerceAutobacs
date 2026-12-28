/**
 * "Want a notification when it ships?" — shown on the order-placed screen, the
 * first sensible moment to ask (never on first launch). Our own card goes first,
 * so the system prompt appears only after the customer says yes; "Not now" is
 * remembered and the card never comes back.
 *
 * Renders nothing when the answer is already settled, in Expo Go, or on web.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton } from '../ui';
import { dismissPrompt, enablePush, permissionState, wasPromptDismissed } from './push';
import { shouldOfferPush } from './pushRules';
import { Text } from '../ui/selectable';

export function PushPrompt() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const [permission, dismissed] = await Promise.all([permissionState(), wasPromptDismissed()]);
      if (live) setShow(shouldOfferPush(permission, dismissed));
    })();
    return () => { live = false; };
  }, []);

  if (!show) return null;

  if (done) {
    return (
      <View style={s.card} accessibilityLiveRegion="polite">
        <Ionicons name="checkmark-circle" size={22} color={colors.green} />
        <Text style={[s.title, { flex: 1 }]}>{"Done — we'll send you a notification at every step."}</Text>
      </View>
    );
  }

  return (
    <View style={s.card}>
      <Ionicons name="notifications-outline" size={22} color={colors.green} />
      <View style={{ flex: 1, gap: spacing.sm }}>
        <Text style={s.title}>Want a notification when it ships?</Text>
        <Text style={s.body}>{"We'll let you know when it's packed, shipped, out for delivery and delivered."}</Text>
        <View style={s.row}>
          <PremiumButton
            label="Yes, tell me"
            variant="green"
            size="sm"
            loading={busy}
            onPress={async () => {
              setBusy(true);
              const ok = await enablePush();
              setBusy(false);
              await dismissPrompt();
              if (ok) setDone(true);
              else setShow(false);
            }}
          />
          <PremiumButton
            label="Not now"
            variant="ghost"
            size="sm"
            onPress={() => { dismissPrompt(); setShow(false); }}
            haptic={false}
          />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.lg,
    marginHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.greenFaint,
  },
  title: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  body: { ...type.small },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
});
