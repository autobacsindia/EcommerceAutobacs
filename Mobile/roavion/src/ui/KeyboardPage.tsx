/**
 * A scrolling page that keeps the box being typed in above the keyboard, on
 * Android and iOS alike. Use it for every page with text fields:
 *
 *   <KeyboardPage style={s.screen} contentContainerStyle={{ padding: spacing.lg }}
 *                 footer={<View style={[s.bar, { paddingBottom: insets.bottom + spacing.md }]}>…</View>}>
 *     …fields…
 *   </KeyboardPage>
 *
 * Why not React Native's KeyboardAvoidingView: since SDK 54 Android draws edge
 * to edge, so the window no longer shrinks for the keyboard, and the old
 * `behavior={undefined}` on Android left the fields under it; on iOS it needed
 * a guessed header offset (90) that is wrong on some phones.
 *
 * - The scroll view scrolls the focused field into view just above the
 *   keyboard (react-native-keyboard-controller's KeyboardAwareScrollView).
 * - The optional footer (pay / next bar) rides up on top of the keyboard, and
 *   the focused field is kept clear of it as well. A footer pads itself for
 *   the home bar (`insets.bottom`); that strip tucks behind the keyboard.
 *   It floats over the page, so leave room for it with `paddingBottom`. This page
 *   places it: a footer that is `position: 'absolute'` itself measures as 0 high,
 *   and the field being typed in then hides behind it.
 */
import { useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, View, type ScrollViewProps } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../theme';

/** On a tablet a form stays a readable column in the middle; phones are narrower than this. */
const FORM = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;

export type KeyboardPageRef = KeyboardAwareScrollViewRef;

export function KeyboardPage({
  style,
  header,
  footer,
  scrollRef,
  fullWidth,
  children,
  ...scrollProps
}: ScrollViewProps & {
  /** Fixed above the scrolling part (a step title). */
  header?: ReactNode;
  /** Fixed under the scrolling part; follows the keyboard up. */
  footer?: ReactNode;
  scrollRef?: Ref<KeyboardPageRef>;
  /** The page lays out its own width (sign in's picture band). */
  fullWidth?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  // Height of the footer above the keyboard (its home-bar padding hides behind the keyboard).
  const [footerHeight, setFooterHeight] = useState(0);
  return (
    <View style={[{ flex: 1 }, style]}>
      {header}
      <KeyboardAwareScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.lg + footerHeight}
        {...scrollProps}
        contentContainerStyle={[!fullWidth && FORM, scrollProps.contentContainerStyle]}
      >
        {children}
      </KeyboardAwareScrollView>
      {footer ? (
        <KeyboardStickyView
          style={s.footer}
          offset={{ closed: 0, opened: insets.bottom }}
          onLayout={(e) => setFooterHeight(Math.max(0, e.nativeEvent.layout.height - insets.bottom))}
        >
          {footer}
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
