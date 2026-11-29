/**
 * The home screen's "what's new" row: unread notices, today's birthdays and
 * anniversaries, and a way into the directory. Each card fails quietly on its
 * own (an older server without these routes just hides that card), so it can
 * never break clocking in above it.
 */
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { daily } from '../api';
import { colors } from '../theme';
import { Card, Chip, Row, T, type IconName } from '../ui';
import { celebrationLine } from './format';
import { dailyKeys } from './keys';

function Tile({ icon, title, sub, onPress, badge }: { icon: IconName; title: string; sub?: string; onPress: () => void; badge?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}${sub ? `. ${sub}` : ''}`}>
      <Card>
        <Row>
          <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={18} color={colors.green} />
          </View>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <T kind="bodyBold">{title}</T>
            {sub ? <T kind="small" numberOfLines={2}>{sub}</T> : null}
          </View>
          {badge ? <Chip label={badge} tone="ok" /> : <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
        </Row>
      </Card>
    </Pressable>
  );
}

export function HomeDailyCards() {
  const notices = useQuery({ queryKey: dailyKeys.noticeSummary, queryFn: () => daily.noticeSummary(), retry: false, refetchInterval: 10 * 60_000 });
  const cel = useQuery({ queryKey: [...dailyKeys.celebrations, 7], queryFn: () => daily.celebrations(7), retry: false, staleTime: 30 * 60_000 });

  const n = notices.data;
  const today = cel.data?.today ?? [];
  const soon = cel.data?.upcoming ?? [];
  const celebrationSub = today.length
    ? today.map((c) => `${c.name.split(/\s+/)[0]}: ${celebrationLine(c).toLowerCase()}`).join(' · ')
    : soon.length
      ? `${soon[0].name.split(/\s+/)[0]} · ${celebrationLine(soon[0])}`
      : 'Nothing this week';

  return (
    <View style={{ gap: 10 }}>
      {n ? (
        <Tile
          icon="megaphone-outline"
          title="Notices"
          sub={n.latest ? n.latest.title : 'No notices yet'}
          badge={n.unread ? `${n.unread} new` : undefined}
          onPress={() => router.push('/announcements')}
        />
      ) : null}
      {cel.data ? (
        <Tile
          icon="gift-outline"
          title={today.length ? 'Celebrate today' : 'Birthdays and anniversaries'}
          sub={celebrationSub}
          onPress={() => router.push('/celebrations')}
        />
      ) : null}
      <Tile icon="people-outline" title="Team directory" sub="Call or WhatsApp a colleague" onPress={() => router.push('/directory')} />
    </View>
  );
}
