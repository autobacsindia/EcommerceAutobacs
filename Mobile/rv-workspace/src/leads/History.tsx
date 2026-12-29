/** A lead's history, newest first, as the server wrote it. */
import { useState } from 'react';
import { View } from 'react-native';
import type { LeadHistoryLine } from '../api';
import { formatWhen } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';

const FIRST = 30;

export function LeadHistory({ lines }: { lines: LeadHistoryLine[] }) {
  const [all, setAll] = useState(false);
  if (!lines.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">History</T>
      <Card style={{ gap: spacing.md }}>
        {(all ? lines : lines.slice(0, FIRST)).map((h, i) => (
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
        {!all && lines.length > FIRST ? <Button label={`Show all ${lines.length}`} onPress={() => setAll(true)} /> : null}
      </Card>
    </View>
  );
}
