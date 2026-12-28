/**
 * Sprocket's reply as plain text components (never HTML): paragraphs, bullets,
 * bold, and [[ref_n]] markers as small links. A marker is a link only when the
 * server returned that ref with this answer AND this person has a screen for it
 * (lib/sprocket refTarget) — otherwise it is not drawn at all.
 */
import { Linking, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import type { SprocketRef } from '../api/sprocket';
import { useAccess } from '../auth/session';
import { refTarget, toBlocks, type Inline, type RefTarget } from '../lib/sprocket';
import { colors, font, type } from '../theme';
import { Text } from '../ui/selectable';

/** The website's address for product links: EXPO_PUBLIC_WEB_URL or expo.extra.webUrl. Unset = no product links. */
const WEB_BASE: string | null =
  process.env.EXPO_PUBLIC_WEB_URL || (Constants.expoConfig?.extra as { webUrl?: string } | undefined)?.webUrl || null;

function open(t: RefTarget): void {
  if (t.kind === 'web') { void Linking.openURL(t.url).catch(() => undefined); return; }
  if (t.kind === 'tab') { router.push(t.pathname); return; }
  if (t.kind === 'order') { router.push({ pathname: '/orders/[id]', params: { id: t.id, list: t.list } }); return; }
  router.push({ pathname: t.pathname, params: { id: t.id } });
}

export function SprocketText({ text, refs = [], color = colors.ink2 }: { text: string; refs?: SprocketRef[]; color?: string }) {
  const access = useAccess();
  const body = { ...type.body, color };
  const parts = (items: Inline[], key: string) => items.map((p, i) => {
    if (p.kind === 'text') return <Text key={`${key}-${i}`} style={p.bold ? { fontFamily: font.bold, color: colors.ink } : undefined}>{p.text}</Text>;
    const target = refTarget(p.ref, access, WEB_BASE);
    if (!target) return null;
    return (
      <Text key={`${key}-${i}`} onPress={() => open(target)} accessibilityRole="link" accessibilityLabel={`Open ${p.ref.label}`} style={{ color: colors.green }}>
        {' '}<Ionicons name="arrow-up-circle-outline" size={16} color={colors.green} />{' '}
      </Text>
    );
  });
  return (
    <View style={{ gap: 8 }}>
      {toBlocks(text, refs).map((b, bi) => (b.kind === 'p' ? (
        <Text key={`b${bi}`} style={body}>{parts(b.parts, `b${bi}`)}</Text>
      ) : (
        <View key={`b${bi}`} style={{ gap: 4 }}>
          {b.items.map((item, li) => (
            <View key={`b${bi}l${li}`} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={body}>•</Text>
              <Text style={[body, { flex: 1 }]}>{parts(item, `b${bi}l${li}`)}</Text>
            </View>
          ))}
        </View>
      )))}
    </View>
  );
}
