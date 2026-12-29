/** A lead's calls to the business number and the orders on that phone (RV web LeadPhoneHistory). The server sends both only to people who can see calls. */
import { View } from 'react-native';
import { router } from 'expo-router';
import type { LeadPhoneHistory } from '../api/types';
import { useAccess } from '../auth/session';
import { STATUS_TEXT, STATUS_TONE, talkTime, whoLine } from '../lib/calls';
import { formatWhen } from '../lib/dates';
import { rupees, statusLabel } from '../lib/format';
import { spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';

export function LeadPhone({ history }: { history: LeadPhoneHistory }) {
  const { calls: seesCalls } = useAccess();
  const { calls, orders } = history;
  if (!calls.length && !orders.length) return null;
  return (
    <Card style={{ gap: spacing.md }}>
      {calls.length ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Phone calls</T>
          {calls.map((c) => (
            <View key={c.id} style={{ gap: 2 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <Chip label={STATUS_TEXT[c.status]} tone={STATUS_TONE[c.status]} />
                {c.callback.needed ? <Chip label="To call back" tone="bad" /> : null}
                <T kind="small">{formatWhen(c.startedAt)}</T>
              </View>
              {whoLine(c) || talkTime(c.durationSec) ? <T kind="caption">{[whoLine(c), talkTime(c.durationSec)].filter(Boolean).join(' · ')}</T> : null}
            </View>
          ))}
          {seesCalls ? <Button label="Open Calls" icon="call-outline" onPress={() => router.push('/calls')} /> : null}
        </View>
      ) : null}
      {orders.length ? (
        <View style={{ gap: 4 }}>
          <T kind="label">Orders on this phone</T>
          {orders.map((o) => (
            <T key={o.id} kind="small">{[o.ref, formatWhen(o.createdAt), statusLabel(o.status), o.total != null ? rupees(o.total) : ''].filter(Boolean).join(' · ')}</T>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
