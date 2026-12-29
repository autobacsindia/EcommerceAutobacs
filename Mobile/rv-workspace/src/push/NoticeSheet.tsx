/**
 * One notification in full. Shown when a line has no screen of its own in this
 * app (a website release alert) or none this person may open: a tap used to
 * reopen the same list, which looked like nothing happened.
 */
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Notice } from '../api';
import { formatWhen } from '../lib/dates';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { Pressable } from '../ui/selectable';

export function NoticeSheet({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!notice} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.shade} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      {notice ? (
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={{ gap: spacing.sm }}>
            <T kind="h2">{notice.title}</T>
            {notice.body ? <T>{notice.body}</T> : null}
            <T kind="caption">{[notice.by, formatWhen(notice.at)].filter(Boolean).join(' · ')}</T>
          </ScrollView>
          <Button label="Close" onPress={onClose} />
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    maxHeight: '75%', gap: spacing.lg, padding: spacing.lg, backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
  },
});
