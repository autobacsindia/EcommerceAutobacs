/**
 * "About this product": the description as short paragraphs with bold
 * sub-headings and bullets, folded after the first few blocks behind a
 * "Read more" link so a long description doesn't bury the reviews.
 */
import { memo, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, fs, spacing, type } from '../theme';
import { aboutBlocks } from './htmlText';
import { Pressable, Text } from '../ui/selectable';

const FOLD = 5;

function AboutText({ text }: { text: string }) {
  const blocks = useMemo(() => aboutBlocks(text), [text]);
  const [open, setOpen] = useState(false);
  // Never end the folded view on a dangling sub-heading.
  let cut = FOLD;
  while (cut > 1 && blocks[cut - 1]?.kind === 'heading') cut -= 1;
  const shown = open ? blocks : blocks.slice(0, cut);
  return (
    <View>
      {shown.map((b, i) =>
        b.kind === 'heading' ? (
          <Text key={i} style={[s.heading, i === 0 && { marginTop: spacing.sm }]}>{b.text}</Text>
        ) : b.kind === 'bullet' ? (
          <View key={i} style={s.bulletRow}>
            <View style={s.dot} />
            <Text style={[type.body, s.text, { flex: 1 }]}>{b.text}</Text>
          </View>
        ) : (
          <Text key={i} style={[type.body, s.text, s.para]}>{b.text}</Text>
        ),
      )}
      {blocks.length > cut && (
        <Pressable
          onPress={() => setOpen((v) => !v)}
          style={s.more}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
        >
          <Text style={s.moreText}>{open ? 'Show less' : 'Read more'}</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.green} />
        </Pressable>
      )}
    </View>
  );
}

export default memo(AboutText);

const s = StyleSheet.create({
  text: { color: colors.ink2 },
  para: { marginTop: spacing.sm },
  heading: { marginTop: spacing.lg, fontFamily: font.bold, fontSize: fs(15), lineHeight: fs(20), color: colors.ink },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.green, marginTop: fs(9) },
  more: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.md, alignSelf: 'flex-start' },
  moreText: { fontFamily: font.semibold, fontSize: fs(14), color: colors.green },
});
