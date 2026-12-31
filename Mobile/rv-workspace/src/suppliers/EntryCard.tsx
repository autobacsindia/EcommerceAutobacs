/** One saved entry, its earlier versions, and "Correct this" for whoever the server allows (RV web EntryCard). */
import { useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { supplierFeedbackApi } from '../api';
import type { FeedbackEntry, FeedbackOptions, FeedbackVersion } from '../api/supplierFeedback';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { showToast } from '../ui/toast';
import { SUPPLIER_FEEDBACK_KEY, SUPPLIERS_KEY } from '../work/keys';
import { FeedbackForm } from './FeedbackForm';

function Version({ v }: { v: FeedbackVersion }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={`${v.score.toFixed(1)} of 5`} tone={v.score < 3 ? 'bad' : 'ok'} icon="star" />
        {v.problems.map((p) => <Chip key={p.key} label={p.label} tone="bad" />)}
      </View>
      <T kind="small">{v.scores.map((s) => `${s.label} ${s.score ?? 'can’t say'}`).join(' · ')}</T>
      {v.comment ? <T>{v.comment}</T> : null}
      <T kind="caption">{v.byName || 'Staff'} · {formatWhen(v.at)}{v.reason ? ` · Corrected: ${v.reason}` : ''}</T>
    </View>
  );
}

export function EntryCard({ entry, options, showOrder }: { entry: FeedbackEntry; options: FeedbackOptions; showOrder?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ gap: spacing.sm }}>
      {showOrder ? <T kind="bodyBold">Order {entry.orderNumber}</T> : null}
      {showOrder ? <T kind="caption">{[entry.orderDate ? formatDay(istDate(new Date(entry.orderDate))) : '', entry.items.join(', ')].filter(Boolean).join(' · ')}</T> : null}
      <Version v={entry} />
      {open ? entry.earlier.map((v) => <View key={v.at} style={{ borderLeftWidth: 2, borderColor: colors.line, paddingLeft: spacing.sm }}><Version v={v} /></View>) : null}
      {entry.earlier.length ? <Button label={open ? 'Hide earlier versions' : 'Show earlier versions'} variant="ghost" onPress={() => setOpen(!open)} /> : null}
      {entry.can.correct && !editing ? <Button label="Correct this" icon="create-outline" onPress={() => setEditing(true)} /> : null}
      {editing ? (
        <FeedbackForm options={options} entry={entry} onCancel={() => setEditing(false)} onSave={async (body, reason) => {
          await supplierFeedbackApi.correct(entry, body, reason);
          setEditing(false);
          showToast({ text: `Feedback corrected · ${entry.supplierName}`, icon: 'checkmark-circle-outline', tone: 'ok' });
          await Promise.all([SUPPLIER_FEEDBACK_KEY, SUPPLIERS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));
        }} />
      ) : null}
    </Card>
  );
}
