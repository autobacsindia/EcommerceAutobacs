/** The coloured line above a customer chat: what the AI is doing, or what went wrong. */
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';
import { T } from '../ui';

export function ChatBanner({ tone, icon, text }: { tone: 'info' | 'warn' | 'bad'; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const fg = tone === 'info' ? colors.info : tone === 'warn' ? colors.warn : colors.bad;
  const bg = tone === 'info' ? colors.infoSoft : tone === 'warn' ? colors.warnSoft : colors.badSoft;
  return (
    <View style={{ flexDirection: 'row', gap: 8, backgroundColor: bg, borderRadius: 10, padding: 10 }}>
      <Ionicons name={icon} size={16} color={fg} style={{ marginTop: 2 }} />
      <T kind="small" style={{ color: fg, flex: 1 }}>{text}</T>
    </View>
  );
}
