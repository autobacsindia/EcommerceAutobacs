/** A lead's history, newest first, as the server wrote it. */
import { View } from 'react-native';
import type { LeadHistoryLine } from '../api';
import { formatWhen } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Card, T } from '../ui';

export function LeadHistory({ lines }: { lines: LeadHistoryLine[] }) {
  if (!lines.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">History</T>
      <Card style={{ gap: spacing.md }}>
        {lines.slice(0, 30).map((h, i) => (
          <View key={h.id ?? `${h.at}-${i}`} style={{ gap: 2 }}>
            <T kind="bodyBold">{h.label}</T>
            {h.notes ? <T>{h.notes}</T> : null}
            <T kind="caption">
              {[h.who, formatWhen(h.at)].filter(Boolean).join(' · ')}
              {h.nextAt ? ` · next by ${formatWhen(h.nextAt)}` : ''}
            </T>
            {h.late ? <T kind="caption" style={{ color: colors.bad }}>Late</T> : null}
          </View>
        ))}
      </Card>
    </View>
  );
}
