/**
 * GTM Home: my Roav Points level this month, or how far the first one is (RV web shows the
 * same in its top bar). Opens My Roav Points. Nothing while loading or on a failed read.
 */
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { teamsApi } from '../api';
import { istMonth } from '../lib/dates';
import { levelText } from '../lib/salesActivity';
import { ROAV_KEY } from '../work/keys';
import { colors, radius } from '../theme';
import { T } from '../ui';
import { PressScale } from '../ui/premium';

export function MyLevel() {
  const month = istMonth();
  const { data } = useQuery({ queryKey: [...ROAV_KEY, 'me', month], queryFn: () => teamsApi.roavPoints(month), staleTime: 60_000, retry: 0 });
  const text = data ? levelText(data) : null;
  if (!text) return null;
  return (
    <PressScale onPress={() => router.push('/roav-points')} accessibilityLabel={`${text}. Open My Roav Points`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.greenSoft, borderRadius: radius.md, padding: 12 }}>
      <Ionicons name="trophy-outline" size={18} color={colors.green} />
      <T kind="bodyBold" style={{ flex: 1, color: colors.green }}>{text}</T>
      <Ionicons name="chevron-forward" size={16} color={colors.green} />
    </PressScale>
  );
}
