/**
 * One HR notice. Opening it marks it seen (POST /hr/me/announcements/:id/seen)
 * once the notice has loaded — a notice not aimed at me is a 404 from the
 * server, so nothing is marked. A PDF or photo opens through a 5-minute link.
 */
import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage } from '../../src/api';
import { isPdf, postedLabel } from '../../src/announcements/pages';
import { useAnnouncement, useMarkSeen } from '../../src/announcements/useAnnouncements';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Row, Screen, SkeletonList, T } from '../../src/ui';

export default function AnnouncementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useAnnouncement(String(id || ''));
  const seen = useMarkSeen();
  const marked = useRef(false);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const a = q.data;

  useEffect(() => {
    if (a && !a.seen && !marked.current) {
      marked.current = true;
      seen.mutate(a.id);
    }
  }, [a, seen]);

  const openFile = async () => {
    if (!a) return;
    setOpening(true);
    setFileError(null);
    try {
      const { url } = await api.announcementFileUrl(a.id);
      await Linking.openURL(url);
    } catch (err) {
      setFileError(errorMessage(err));
    } finally {
      setOpening(false);
    }
  };

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.isPending ? (
        <SkeletonList rows={3} />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : a ? (
        <Card style={{ gap: spacing.md }}>
          <Row>
            <T kind="caption">{postedLabel(a.publishedAt)}{a.editedAt ? ' · edited' : ''}</T>
            {a.pinned ? <Chip label="Pinned" tone="info" icon="pin" /> : null}
          </Row>
          <T kind="h2">{a.title}</T>
          <T>{a.body}</T>
          {a.attachment ? (
            <View style={{ gap: spacing.xs }}>
              <Button
                label={opening ? 'Opening…' : `Open ${a.attachment.fileName}`}
                icon={isPdf(a) ? 'document-text-outline' : 'image-outline'}
                variant="ghost"
                onPress={() => void openFile()}
                disabled={opening}
              />
              {fileError ? (
                <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center' }}>
                  <Ionicons name="alert-circle-outline" size={16} color={colors.bad} />
                  <T kind="small" style={{ color: colors.bad }}>{fileError}</T>
                </View>
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
