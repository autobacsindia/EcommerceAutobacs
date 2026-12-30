/** Search staff logins and pick one. `anyLogin`: picking a manager, so a login that already has a profile is fine too. */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, staffAdminApi, type StaffLogin } from '../api';
import { Button, ErrorState, Field, Li, SkeletonList, T } from '../ui';
import { Pressable } from '../ui/selectable';
import { loginChoice, loginLine } from './forms';

export function LoginPicker({ person = {}, anyLogin, busy, onPick, onCancel }: {
  person?: { id?: string; user?: string | null }; anyLogin?: boolean; busy: boolean; onPick: (l: StaffLogin) => void; onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const found = useQuery({ queryKey: ['staff', 'logins', q], queryFn: () => staffAdminApi.searchLogins(q), retry: false });
  return (
    <View style={{ gap: 8 }}>
      <Field label="Type a name, email or username" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} maxLength={80} />
      {found.isPending ? <SkeletonList rows={3} /> : found.isError ? (
        <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} />
      ) : found.data.length ? (
        <View>
          {found.data.map((l, i) => {
            const { free, note } = loginChoice(l, person, anyLogin);
            return (
              <Pressable key={l.id} onPress={() => onPick(l)} disabled={busy || !free} accessibilityRole="button" accessibilityLabel={`Choose ${l.name}`} style={{ opacity: busy || !free ? 0.55 : 1 }}>
                <Li last={i === found.data.length - 1}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{l.name}</T>
                    <T kind="small">{loginLine(l)}</T>
                    {note ? <T kind="caption">{note}</T> : null}
                  </View>
                </Li>
              </Pressable>
            );
          })}
        </View>
      ) : <T kind="small">No staff login matches. Add them in the staff panel first.</T>}
      <Button label="Cancel" variant="ghost" onPress={onCancel} disabled={busy} />
    </View>
  );
}
