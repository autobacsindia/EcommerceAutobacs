/** Add something to the sales calendar. `day` = the day it was opened from. */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../src/api';
import { EventForm } from '../../src/calendar/EventForm';
import { CALENDAR_KEY } from '../../src/calendar/parts';
import { useMonth } from '../../src/calendar/useMonth';
import { FeatureScreen } from '../../src/featureFlags';
import { isDay, savedMessage } from '../../src/lib/calendar';
import { formatDay, istDate } from '../../src/lib/dates';
import { ErrorState, Screen } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';

function NewEventContent() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = isDay(params.day) ? params.day : istDate();
  const router = useRouter();
  const qc = useQueryClient();
  const { q } = useMonth(day.slice(0, 7));
  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: 'New on the calendar' }} />
      <EventForm
        day={day} you={q.data.you} people={q.data.people} onCancel={() => router.back()}
        onSaved={(r) => {
          void qc.invalidateQueries({ queryKey: CALENDAR_KEY });
          if (r.outcome === 'planned') void qc.invalidateQueries({ queryKey: ['leads'] });
          showToast({ text: savedMessage(r, formatDay), icon: 'checkmark-circle' });
          const saved = r.event?.day;
          if (saved && saved !== day) router.dismissTo({ pathname: '/calendar', params: { day: saved, at: String(Date.now()) } });
          else router.back();
        }}
      />
    </Screen>
  );
}

export default function NewEvent() {
  return <FeatureScreen feature="calendar" name="Sales calendar"><NewEventContent /></FeatureScreen>;
}
