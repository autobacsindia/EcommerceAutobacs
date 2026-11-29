/**
 * Company directory: who works here, their team and WORK phone (tap to call or
 * WhatsApp). The server sends only these fields — never a personal number.
 */
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { daily, errorMessage, type Colleague } from '../src/api';
import { Avatar } from '../src/daily/Avatar';
import { callLink, whatsappLink } from '../src/daily/format';
import { dailyKeys } from '../src/daily/keys';
import { colors, font } from '../src/theme';
import { Button, Card, ErrorState, Field, Li, Loading, Screen, T } from '../src/ui';

const TEAMS = [
  { value: '', label: 'All' },
  { value: 'sales', label: 'GTM' },
  { value: 'operations', label: 'Operations' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'hr', label: 'HR' },
  { value: 'developer', label: 'Developer' },
];

function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function IconAction({ icon, label, href }: { icon: 'call' | 'logo-whatsapp'; label: string; href: string }) {
  return (
    <Pressable
      onPress={() => void Linking.openURL(href)}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={18} color={colors.green} />
    </Pressable>
  );
}

function Person({ p, last }: { p: Colleague; last: boolean }) {
  const call = callLink(p.workPhone);
  const wa = whatsappLink(p.workPhone);
  return (
    <Li last={last}>
      <Avatar name={p.name} url={p.photoUrl} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <T kind="bodyBold">{p.name}</T>
        <T kind="small">{[p.designation, p.teamLabel].filter(Boolean).join(' · ')}</T>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {call ? <IconAction icon="call" label={`Call ${p.name}`} href={call} /> : null}
        {wa ? <IconAction icon="logo-whatsapp" label={`WhatsApp ${p.name}`} href={wa} /> : null}
      </View>
    </Li>
  );
}

export default function Directory() {
  const [text, setText] = useState('');
  const [team, setTeam] = useState('');
  const q = useDebounced(text);
  const list = useInfiniteQuery({
    queryKey: [...dailyKeys.directory, q, team],
    queryFn: ({ pageParam }) => daily.directory({ q, team, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 5 * 60_000,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Screen edges={['bottom']} refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Field label="Search by name, role or team" value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" placeholder="e.g. Asha, accounts" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {TEAMS.map((t) => {
          const on = t.value === team;
          return (
            <Pressable
              key={t.value || 'all'}
              onPress={() => setTeam(t.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, backgroundColor: on ? colors.green : colors.card, borderWidth: 1, borderColor: on ? colors.green : colors.line }}
            >
              <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 13, color: on ? colors.white : colors.ink }}>{t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : items.length ? (
        <>
          <Card style={{ paddingVertical: 4 }}>
            {items.map((p, i) => <Person key={p.id} p={p} last={i === items.length - 1} />)}
          </Card>
          {list.hasNextPage ? <Button label="Show more" loading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} /> : null}
        </>
      ) : (
        <Card>
          <T kind="small">No one matches that search.</T>
        </Card>
      )}
    </Screen>
  );
}
