/**
 * Godowns: the places this supplier keeps stock. Add, rename, close (only when
 * empty) and reopen. Units are the server's count of what each one holds.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { Godown } from '../src/api/types';
import { godownsKey } from '../src/features/listingCache';
import { useGodowns } from '../src/features/StockPickers';
import { colors, spacing } from '../src/theme';
import { Banner, Button, Card, ErrorState, Field, Loading, T } from '../src/ui';

export default function Godowns() {
  const qc = useQueryClient();
  const godowns = useGodowns();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [rename, setRename] = useState('');
  const done = (list: Godown[]) => { qc.setQueryData(godownsKey, list); setName(''); setEditing(null); };
  const add = useMutation({ mutationFn: () => api.addGodown(name.trim()), onSuccess: done });
  const update = useMutation({ mutationFn: (v: { id: string; name?: string; active?: boolean }) => api.updateGodown(v.id, { name: v.name, active: v.active }), onSuccess: done });

  if (godowns.isPending) return <Loading />;
  if (godowns.isError) return <ErrorState message={errorMessage(godowns.error)} onRetry={() => void godowns.refetch()} />;
  const error = add.error ?? update.error;

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <T kind="small">Keep stock in more than one place? Add each godown or shop here. Then choose the godown when you receive, sell, count or move stock.</T>
      {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
      {godowns.data.map((g) => (
        <Card key={g.id} style={{ gap: spacing.sm, opacity: g.active ? 1 : 0.7 }}>
          {editing === g.id ? (
            <>
              <Field label="Name" value={rename} onChangeText={setRename} maxLength={40} autoFocus containerStyle={{ marginBottom: 0 }} />
              <View style={styles.row}>
                <Button small label="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setEditing(null)} />
                <Button small label="Save" style={{ flex: 1 }} disabled={!rename.trim()} loading={update.isPending}
                  onPress={() => update.mutate({ id: g.id, name: rename.trim() })} />
              </View>
            </>
          ) : (
            <>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{g.name}</T>
                  <T kind="caption">{g.main ? 'Main godown' : g.active ? 'Open' : 'Closed'} · {g.units ?? 0} units</T>
                </View>
              </View>
              <View style={styles.row}>
                <Button small variant="ghost" icon="create-outline" label="Rename" onPress={() => { setEditing(g.id); setRename(g.name); update.reset(); }} />
                {!g.main ? (
                  <Button small variant="ghost" label={g.active ? 'Close' : 'Reopen'} disabled={update.isPending}
                    onPress={() => update.mutate({ id: g.id, active: !g.active })} />
                ) : null}
              </View>
            </>
          )}
        </Card>
      ))}
      <Card style={{ gap: spacing.sm }}>
        <Field label="Add a godown" value={name} onChangeText={setName} maxLength={40} placeholder="e.g. Kakkanad store" containerStyle={{ marginBottom: 0 }} />
        <Button label="Add godown" icon="add" disabled={!name.trim()} loading={add.isPending} onPress={() => add.mutate()} />
      </Card>
      <T kind="caption" style={{ color: colors.muted }}>A godown with stock cannot be closed. Move its stock first, or count it to 0.</T>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } });
