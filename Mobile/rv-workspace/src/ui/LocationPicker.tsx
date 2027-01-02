/** State → district → town for a supplier, as RV web's form: each found by typing, a missing town added after a check. */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplyApi } from '../api';
import { findPlaces, isNewPlace, type LocationDraft, type Named } from '../lib/supplierLocation';
import { colors, spacing } from '../theme';
import { Button, Field, T } from './index';
import { ChipRow, FilterChip } from './premium';

export const LOCATIONS_KEY = ['supplier-locations'] as const;
const placesKey = (district: string) => [...LOCATIONS_KEY, district] as const;

function PickOne<P extends Named>({ label, value, list, onPick, onAdd, none }: { label: string; value: string; list: P[]; onPick: (x: P) => void; onAdd?: (typed: string) => void; none: string }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const show = () => { setWord(''); setOpen(true); };
  if (!open) return <View style={{ gap: 6 }}><T kind="label">{label}</T><Button label={value || `Choose ${label.toLowerCase()}`} icon="location-outline" onPress={show} /></View>;
  const found = findPlaces(list, word);
  const typed = word.trim().replace(/\s+/g, ' ');
  const adding = !!onAdd && isNewPlace(list, typed);
  return (
    <View style={{ gap: spacing.sm }}>
      {/* The matches sit above the box: below it, the keyboard covers them. */}
      <ChipRow>{found.map((x) => <FilterChip key={x.name} label={x.name} on={x.name === value} onPress={() => { onPick(x); setOpen(false); }} />)}</ChipRow>
      {!found.length && !adding ? <T kind="caption">{none}</T> : null}
      {adding ? <Button label={`Add “${typed}”`} icon="add" onPress={() => { onAdd?.(typed); setOpen(false); }} /> : null}
      <Field label={`Find the ${label.toLowerCase()}`} value={word} onChangeText={setWord} autoCorrect={false} autoFocus maxLength={60} />
      <Button label="Close" variant="ghost" onPress={() => setOpen(false)} />
    </View>
  );
}

export function LocationPicker({ value, savedCity, onChange, onClear }: { value: LocationDraft | null; savedCity: string; onChange: (l: LocationDraft) => void; onClear: () => void }) {
  const qc = useQueryClient();
  const [toAdd, setToAdd] = useState('');
  const lists = useQuery({ queryKey: LOCATIONS_KEY, queryFn: () => supplyApi.supplierLocations(), staleTime: 60 * 60 * 1000 });
  const district = value?.districtCode ?? '';
  const towns = useQuery({ queryKey: placesKey(district), queryFn: () => supplyApi.districtPlaces(district), enabled: !!district, staleTime: 60 * 1000 });
  const add = useMutation({
    mutationFn: (name: string) => supplyApi.addSupplierPlace({ stateCode: value!.stateCode, districtCode: district, name }),
    onSuccess: async (place) => {
      onChange({ ...value!, place: place.name });
      setToAdd('');
      await qc.invalidateQueries({ queryKey: placesKey(district) });
    },
  });
  const pick = (l: LocationDraft) => { setToAdd(''); add.reset(); onChange(l); };
  const clear = () => { setToAdd(''); onClear(); };

  const state = lists.data?.states.find((s) => s.code === value?.stateCode);
  const reads = district
    ? towns.data?.places.find((p) => p.name === value?.place)?.customerCity ?? towns.data?.customerCity ?? ''
    : value ? '' : savedCity;
  return (
    <View style={{ gap: spacing.sm }}>
      {!value && savedCity ? <T kind="small">{`Saved city: ${savedCity}. It stays as it is unless you choose a location.`}</T> : null}
      {lists.data
        ? <PickOne label="State" value={value?.state ?? ''} list={lists.data.states} none="No such state." onPick={(s) => { if (s.code !== value?.stateCode) pick({ stateCode: s.code, state: s.name }); }} />
        : <T kind="body">{value ? [value.place, value.district, value.state].filter(Boolean).join(', ') : lists.isPending ? 'Loading…' : ''}</T>}
      {value && state ? (
        <PickOne key={value.stateCode} label="District" value={value.district ?? ''} list={state.districts} none="No such district in this state."
          onPick={(d) => { if (d.code !== district) pick({ stateCode: value.stateCode, state: value.state, districtCode: d.code, district: d.name, place: '' }); }} />
      ) : null}
      {value && district && towns.data ? (
        <PickOne key={district} label="City or town" value={value.place ?? ''} list={towns.data.places} none="Not in the list. Ask Procurement to add it, or leave it empty."
          onPick={(p) => pick({ ...value, place: p.name })} onAdd={lists.data?.canAdd ? (name) => { add.reset(); setToAdd(name); } : undefined} />
      ) : null}
      {toAdd ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small">{`Add ${toAdd} to ${value?.district}, ${value?.state}? Check the spelling: everyone who adds suppliers will see it. Customers never do.`}</T>
          {add.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(add.error)}</T> : null}
          <Button label="Add place" loading={add.isPending} onPress={() => add.mutate(toAdd)} />
          <Button label="Cancel" variant="ghost" disabled={add.isPending} onPress={() => setToAdd('')} />
        </View>
      ) : null}
      {lists.isError || towns.isError ? (
        <>
          <T kind="small" style={{ color: colors.bad }}>Could not load the locations. What is saved stays as it is.</T>
          <Button label="Try again" variant="ghost" onPress={() => void (lists.isError ? lists.refetch() : towns.refetch())} />
        </>
      ) : null}
      <T kind="caption">{reads ? `Customers may see only the city name ${reads}, never the supplier.` : 'Where their parcels leave from. Leave it empty for a supplier outside India.'}</T>
      {value || savedCity ? <Button label="Clear location" variant="ghost" onPress={clear} /> : null}
    </View>
  );
}
