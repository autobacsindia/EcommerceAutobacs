/** What the Google Sheet holds for a Meta lead, its changes here, and the sheet's own problems (RV web MetaLeadCard / MetaLeadPanel / MetaLeadsList). */
import { useState } from 'react';
import { View } from 'react-native';
import type { MetaLeadDetail, MetaLeadSync } from '../api';
import { formatWhen } from '../lib/dates';
import { fromTheSheet, sheetDetails, syncNotes } from '../lib/metaLead';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';

const Lines = ({ rows }: { rows: { label: string; value: string }[] }) => (
  <>{rows.map((r, i) => <T key={`${r.label}-${i}`} kind="small"><T kind="small" style={{ color: colors.muted }}>{r.label}: </T>{r.value}</T>)}</>
);

/** `readAll`: this person cannot edit, so the whole row is offered to read (editors have it in the form). */
export function MetaSheet({ lead, readAll }: { lead: MetaLeadDetail; readAll: boolean }) {
  const [open, setOpen] = useState(false);
  const typed = fromTheSheet(lead);
  const edits = lead.edits ?? [];
  if (!typed.length && !readAll && !edits.length) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      {typed.length && !(readAll && open) ? <><T kind="label">From the sheet</T><Lines rows={typed} /></> : null}
      {readAll && open ? <><T kind="label">Details</T><Lines rows={sheetDetails(lead)} /></> : null}
      {readAll ? <Button label={open ? 'Hide details' : 'Details'} icon="document-text-outline" onPress={() => setOpen(!open)} /> : null}
      {edits.length ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Changes</T>
          {edits.map((e, i) => (
            <View key={`${e.at}-${i}`} style={{ gap: 2 }}>
              <T kind="small"><T kind="bodyBold">{e.who || 'Someone'}</T> · {formatWhen(e.at)}</T>
              {e.changes.map((c, n) => <T key={n} kind="caption">{c.field}: was {c.from || '(empty)'}, now {c.to || '(empty)'}</T>)}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const INK = { bad: colors.bad, warn: colors.warn, info: colors.info, grey: colors.muted } as const;
export function SheetNotes({ sync }: { sync: MetaLeadSync | undefined }) {
  const notes = syncNotes(sync);
  const problems = notes.filter((n) => n.tone !== 'grey');
  return (
    <>
      {problems.length ? <Card style={{ gap: spacing.sm }}>{problems.map((n) => <T key={n.text} kind="small" selectable style={{ color: INK[n.tone] }}>{n.text}</T>)}</Card> : null}
      {notes.filter((n) => n.tone === 'grey').map((n) => <T key={n.text} kind="caption">{n.text}</T>)}
    </>
  );
}
