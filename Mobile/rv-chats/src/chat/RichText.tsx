/**
 * Draws a message's formatting (lib/richText.ts) with native text styles —
 * bold, italic, underline, strike, code, colours, highlights, quotes, lists,
 * code blocks, links and @mentions. Plain old messages draw exactly as before.
 */
import { memo, useMemo, type ReactNode } from 'react';
import { Linking, StyleSheet, View, type TextStyle } from 'react-native';
import { HIGHLIGHTS, parseMessage, textColour, type Inline } from '../lib/richText';
import { colors, font, palette, scheme } from '../theme';
import { showMenu } from '../ui/menu';
import { copyText } from './clipboard';
import { Text } from '../ui/selectable';

/** A phone number asks what to do with it (WhatsApp's little menu); anything else opens. */
function openLink(url: string) {
  const go = (u: string) => void Linking.openURL(u).catch(() => {});
  if (!url.startsWith('tel:')) return go(url);
  const number = url.slice(4);
  showMenu([
    { label: `Call ${number}`, run: () => go(url) },
    { label: 'Open in WhatsApp', run: () => go(`https://wa.me/${number.replace('+', '')}`) },
    { label: 'Copy number', run: () => void copyText(number) },
  ]);
}

function inline(nodes: Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.t) {
      case 'text': return n.v;
      case 'code': return <Text key={k} style={styles.code}>{n.v}</Text>;
      case 'mention': return <Text key={k} style={styles.mention}>{n.v}</Text>;
      case 'link':
        return (
          <Text key={k} style={styles.link} accessibilityRole="link" onPress={() => openLink(n.url)} onLongPress={() => void copyText(n.url.replace(/^(tel|mailto):/, ''))}>
            {inline(n.children, k)}
          </Text>
        );
      case 'colour': return <Text key={k} style={{ color: textColour(n.colour, scheme) }}>{inline(n.children, k)}</Text>;
      case 'highlight': return <Text key={k} style={{ backgroundColor: HIGHLIGHTS[n.colour], color: palette.cam }}>{inline(n.children, k)}</Text>;
      default: return <Text key={k} style={MARK[n.t]}>{inline(n.children, k)}</Text>;
    }
  });
}

function RichTextView({ text, names, style }: { text: string; names: string[]; style: TextStyle }) {
  const blocks = useMemo(() => parseMessage(text, names), [text, names]);
  // The common case — one plain paragraph — stays a single <Text> (selectable, cheapest).
  if (blocks.length === 1 && blocks[0].t === 'para') return <Text style={style}>{inline(blocks[0].children, 'p')}</Text>;
  return (
    <View style={{ gap: 4 }}>
      {blocks.map((b, i) => {
        const k = `b${i}`;
        if (b.t === 'para') return <Text key={k} style={style}>{inline(b.children, k)}</Text>;
        if (b.t === 'quote') {
          return (
            <View key={k} style={styles.quote}>
              <Text style={[style, { color: colors.ink2 }]}>{inline(b.children, k)}</Text>
            </View>
          );
        }
        if (b.t === 'codeblock') return <Text key={k} style={styles.codeBlock}>{b.v}</Text>;
        return (
          <View key={k} style={{ gap: 2 }}>
            {b.items.map((item, j) => (
              <View key={j} style={styles.item}>
                <Text style={[style, styles.marker]}>{b.ordered ? `${b.numbers?.[j] ?? j + 1}.` : '•'}</Text>
                <Text style={[style, { flex: 1 }]}>{inline(item, `${k}.${j}`)}</Text>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

export const RichText = memo(RichTextView);

const MARK: Record<'bold' | 'italic' | 'underline' | 'strike', TextStyle> = {
  bold: { fontFamily: font.bold },
  // DM Sans ships no italic face here; skew-free "italic" via fontStyle works on both platforms.
  italic: { fontStyle: 'italic' },
  underline: { textDecorationLine: 'underline' },
  strike: { textDecorationLine: 'line-through' },
};

const styles = StyleSheet.create({
  code: { fontFamily: 'monospace', fontSize: 14, backgroundColor: colors.page, color: colors.code },
  codeBlock: { fontFamily: 'monospace', fontSize: 13, backgroundColor: colors.page, color: colors.ink, padding: 8, borderRadius: 6 },
  mention: { fontFamily: font.bold, color: colors.greenText },
  link: { color: colors.info, textDecorationLine: 'underline' },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.line, paddingLeft: 8 },
  item: { flexDirection: 'row', gap: 6 },
  marker: { minWidth: 14 },
});
