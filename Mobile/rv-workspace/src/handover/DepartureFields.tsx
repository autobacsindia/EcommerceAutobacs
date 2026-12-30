/** The dates, the private reason and who takes over: the same boxes when a resignation is recorded and when it is changed. */
import { useQuery } from '@tanstack/react-query';
import { deskApi, errorMessage, type DepartureInput } from '../api';
import { istDate } from '../lib/dates';
import { REASON_MAX } from '../lib/handover';
import { colors } from '../theme';
import { Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { FilterSelect } from '../ui/FilterSelect';
import { HANDOVER_KEY } from '../work/keys';

export const usePeople = () => useQuery({ queryKey: [...HANDOVER_KEY, 'people'], queryFn: () => deskApi.recordablePeople(), staleTime: 60_000 });

export function DepartureFields({ value, onChange, leaverId, named }: {
  value: DepartureInput;
  onChange: (patch: Partial<DepartureInput>) => void;
  leaverId: string;
  /** Who is named now, so their name shows even when they are no longer on the list. */
  named?: { id: string; name: string } | null;
}) {
  const people = usePeople();
  const options = (people.data ?? []).filter((p) => p.id !== leaverId).map((p) => ({ value: p.id, label: `${p.name} (${p.teamLabel})` }));
  if (named && !options.some((o) => o.value === named.id)) options.unshift({ value: named.id, label: named.name });
  return (
    <>
      <DateField label="Resigned on" value={value.resignedOn} onChange={(resignedOn) => onChange({ resignedOn })} max={istDate()} />
      <DateField label="Last day" value={value.lastDay} onChange={(lastDay) => onChange({ lastDay })} min={value.resignedOn || undefined} />
      <T kind="label">Who takes over (optional)</T>
      <FilterSelect label="Who takes over" allLabel="Not named yet" value={value.successorId} onChange={(successorId) => onChange({ successorId })} options={options} />
      {people.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(people.error)}</T> : null}
      <Field label="Reason (private: only HR, admins and their team head)" value={value.reason} onChangeText={(reason) => onChange({ reason })} multiline maxLength={REASON_MAX} />
    </>
  );
}
