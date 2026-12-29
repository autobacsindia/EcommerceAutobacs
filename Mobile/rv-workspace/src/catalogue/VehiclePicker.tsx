/**
 * Pick vehicles for a product or a coupon.
 *   GET /vehicles/admin/list                      the first 500 (the server says `truncated` when there are more)
 *   GET /vehicles/admin/all?page=1&limit=20&search=   only when the list was cut: what is typed is searched on the server
 * `known` labels the vehicles already picked, so one outside the first 500 still shows its name.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type VehicleOption } from '../api';
import { CATALOGUE_KEYS } from '../api/catalogue';
import { mergeVehicles, vehicleLabel } from '../lib/catalogueForms';
import { colors } from '../theme';
import { ErrorState, T } from '../ui';
import { useDebounced } from '../ui/useDebounced';
import { PickList } from './parts';

const PICKER_STALE = 5 * 60_000;

export function VehiclePicker({ selected, onChange, known = [], error }: {
  selected: string[];
  /** `vehicles` = every vehicle this picker can name, for the screen's own labels. */
  onChange: (ids: string[], vehicles: VehicleOption[]) => void;
  known?: VehicleOption[];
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
  if (all.error && !all.data) return <ErrorState message={errorMessage(all.error)} onRetry={() => void all.refetch()} />;
  const vehicles = mergeVehicles(all.data?.vehicles ?? [], more.data?.vehicles ?? [], picked, known);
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
