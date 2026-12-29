/**
 * Pick vehicles for a product or a coupon.
 *   GET /vehicles/admin/list                      the first 500 (the server says `truncated` when there are more)
 *   GET /vehicles/admin/all?page=1&limit=20&search=   only when the list was cut: what is typed is searched on the server
 *   GET /vehicles/:id                             a picked vehicle outside the first 500 that nobody named
 * `known` labels the vehicles already picked, when the screen has their names.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type VehicleOption } from '../api';
import { CATALOGUE_KEYS } from '../api/catalogue';
import { mergeVehicles, vehicleLabel } from '../lib/catalogueForms';
import { colors } from '../theme';
import { ErrorState, T } from '../ui';
import { useDebounced } from '../ui/useDebounced';
import { PickList } from './parts';

const PICKER_STALE = 5 * 60_000;

export function VehiclePicker({ selected, onChange, known = [], error, onNames }: {
  selected: string[];
  /** `vehicles` = every vehicle this picker can name, for the screen's own labels. */
  onChange: (ids: string[], vehicles: VehicleOption[]) => void;
  known?: VehicleOption[];
  /** Told the name of every vehicle the picker knows (for the question before saving). */
  onNames?: (names: Map<string, string>) => void;
  error?: string;
}) {
  const [text, setText] = useState('');
  // Vehicles picked from a server search stay named after the search changes.
  const [picked, setPicked] = useState<VehicleOption[]>([]);
  const all = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'vehicles'], queryFn: () => catalogueApi.vehicleOptions(), staleTime: PICKER_STALE });
  const search = useDebounced(text.trim());
  const cut = all.data?.truncated === true;
  const more = useQuery({
    queryKey: [...CATALOGUE_KEYS.pickers, 'vehicles', 'search', search],
    queryFn: () => catalogueApi.vehicles({ page: 1, search }),
    enabled: cut && search.length > 1,
    staleTime: PICKER_STALE,
  });
  const unnamed = cut ? selected.filter((id) => !mergeVehicles(all.data?.vehicles ?? [], picked, known).some((v) => v._id === id)).slice(0, 50) : [];
  const rest = useQuery({
    queryKey: [...CATALOGUE_KEYS.pickers, 'vehicles', 'named', unnamed.join()],
    queryFn: () => Promise.all(unnamed.map((id) => catalogueApi.vehicle(id))),
    enabled: unnamed.length > 0,
    staleTime: PICKER_STALE,
  });
  const vehicles = mergeVehicles(all.data?.vehicles ?? [], more.data?.vehicles ?? [], picked, known, rest.data ?? []);
  const nameText = JSON.stringify(vehicles.map((v) => [v._id, vehicleLabel(v)]));
  useEffect(() => { onNames?.(new Map(JSON.parse(nameText) as [string, string][])); }, [nameText, onNames]);
  if (all.error && !all.data) return <ErrorState message={errorMessage(all.error)} onRetry={() => void all.refetch()} />;
  return (
    <>
      <PickList
        options={vehicles.map((v) => ({ id: v._id, label: vehicleLabel(v), hint: v.isActive === false ? 'switched off' : undefined }))}
        selected={selected}
        onChange={(ids) => { setPicked(vehicles.filter((v) => ids.includes(v._id))); onChange(ids, vehicles); }}
        onSearch={setText}
        placeholder="Make or model"
        error={error}
      />
      {cut ? <T kind="caption">There are more than 500 vehicles. Type the make or model to search all of them.</T> : null}
      {more.error ? <T kind="small" style={{ color: colors.bad }}>Could not search the rest: {errorMessage(more.error)}</T> : null}
    </>
  );
}
