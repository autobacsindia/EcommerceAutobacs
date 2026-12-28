/**
 * A list of choices: the native action sheet on iPhone, a bottom sheet on
 * Android. Use this rather than Alert for more than two choices — an Android
 * alert shows three buttons at most and silently drops the rest.
 */
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font, radius, spacing } from '../theme';
import { Pressable, Text } from './selectable';

export type MenuItem = { label: string; run: () => void; destructive?: boolean };

export function showMenu(items: MenuItem[]) {
  if (Platform.OS === 'ios') {
    const labels = [...items.map((i) => i.label), 'Cancel'];
    const destructiveButtonIndex = items.findIndex((i) => i.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      { options: labels, cancelButtonIndex: labels.length - 1, ...(destructiveButtonIndex >= 0 ? { destructiveButtonIndex } : {}) },
      (i) => items[i]?.run(),
    );
    return;
  }
  // Android alerts take three buttons at most: show the list as a small menu instead.
  if (menuHandler) menuHandler(items);
  else Alert.alert('', undefined, items.slice(0, 3).map((i) => ({ text: i.label, onPress: i.run })));
}

/** The Android/web menu is a modal rendered by <ActionMenuHost/> (mounted once in the root layout). */
let menuHandler: ((items: MenuItem[]) => void) | null = null;

export function ActionMenuHost() {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const { bottom } = useSafeAreaInsets();
  useEffect(() => {
    menuHandler = setItems;
    return () => {
      menuHandler = null;
    };
  }, []);
  return (
    <Modal visible={!!items} transparent animationType="fade" onRequestClose={() => setItems(null)} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={() => setItems(null)} accessibilityLabel="Close menu">
        <View style={[styles.menu, { paddingBottom: bottom + spacing.md }]}>
          <View style={styles.grabber} />
          <ScrollView bounces={false}>
            {(items ?? []).map((i, n) => (
              <Pressable
                key={`${n}-${i.label}`}
                onPress={() => {
                  setItems(null);
                  i.run();
                }}
                style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: colors.page }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.menuText, i.destructive && { color: colors.bad }]}>{i.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  menu: { maxHeight: '80%', backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: spacing.sm },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  menuItem: { paddingHorizontal: spacing.xl, paddingVertical: 14 },
  menuText: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
});
