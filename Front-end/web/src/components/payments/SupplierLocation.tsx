'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import SearchSelect from '@/components/ui/SearchSelect';
import { isSamePlace } from '@/lib/placeSearch';
import { errorMessage } from './api';
import { addSupplierPlace, listDistrictPlaces, listSupplierLocations, supplierKeys, type SupplierLocation } from './suppliers';

const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';
const LIST_FRESH = 60 * 60 * 1000;

/** What the boxes hold: nothing, or a state with perhaps a district and a town. */
export type LocationDraft = Omit<SupplierLocation, 'districtCode' | 'district' | 'place'> & Partial<SupplierLocation>;

/** "Adoor, Pathanamthitta, Kerala" */
export const locationLine = (l: SupplierLocation) => [l.place === l.district ? '' : l.place, l.district, l.state].filter(Boolean).join(', ');

/**
 * Where a supplier is: state → district → town, each found by typing. Changing one empties
 * the ones after it, so a town never stays under another district. `savedCity` is the city
 * of a supplier saved before this; it is left alone until a location is chosen or cleared.
 */
export default function SupplierLocationPicker({ value, savedCity, onChange, onClear }: {
  value: LocationDraft | null;
  savedCity: string;
  onChange: (l: LocationDraft) => void;
  onClear: () => void;
}) {
  const qc = useQueryClient();
  const [toAdd, setToAdd] = useState('');
  const lists = useQuery({ queryKey: supplierKeys.locations, queryFn: listSupplierLocations, staleTime: LIST_FRESH });
  const district = value?.districtCode ?? '';
  const towns = useQuery({ queryKey: supplierKeys.places(district), queryFn: () => listDistrictPlaces(district), enabled: !!district, staleTime: 60 * 1000 });
  const state = lists.data?.states.find((s) => s.code === value?.stateCode);
  const places = towns.data?.places ?? [];
  const choices = places.map((p) => ({ value: p.name, label: p.name, aka: p.aka, hint: p.added ? 'Added by staff' : undefined }));
  const add = useMutation({
    mutationFn: (name: string) => addSupplierPlace({ stateCode: value!.stateCode, districtCode: district, name }),
    onSuccess: async (res) => {
      onChange({ ...value!, place: res.place.name });
      setToAdd('');
      await qc.invalidateQueries({ queryKey: supplierKeys.places(district) });
    },
  });
  const pick = (l: LocationDraft) => { setToAdd(''); add.reset(); onChange(l); };
  const reads = value?.districtCode
    ? places.find((p) => p.name === value.place)?.customerCity ?? towns.data?.customerCity ?? ''
    : value ? '' : savedCity;

  return (
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className={label}>Location</legend>
      {!value && savedCity && (
        <p className="mb-2 rounded-lg bg-gray-50 p-2 text-sm text-gray-700">Saved city: <span className="font-semibold text-gray-900">{savedCity}</span>. It stays as it is unless you choose a location below.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={label} htmlFor="sup-state">State</label>
          <SearchSelect id="sup-state" placeholder="Search state" value={value?.stateCode ?? ''} valueLabel={value?.state} loading={lists.isPending}
            disabled={lists.isError} choices={(lists.data?.states ?? []).map((s) => ({ value: s.code, label: s.name }))}
            onPick={(c) => { if (c.value !== value?.stateCode) pick({ stateCode: c.value, state: c.label }); }} />
        </div>
        <div>
          <label className={label} htmlFor="sup-district">District</label>
          <SearchSelect id="sup-district" placeholder={value ? 'Search district' : 'Choose the state first'} value={district} valueLabel={value?.district} disabled={!state}
            choices={(state?.districts ?? []).map((d) => ({ value: d.code, label: d.name, aka: d.aka }))}
            onPick={(c) => { if (c.value !== district) pick({ stateCode: value!.stateCode, state: value!.state, districtCode: c.value, district: c.label, place: '' }); }} />
        </div>
        <div>
          <label className={label} htmlFor="sup-town">City or town</label>
          <SearchSelect id="sup-town" placeholder={district ? 'Search city or town' : 'Choose the district first'} value={value?.place ?? ''} valueLabel={value?.place}
            disabled={!district || towns.isError} loading={!!district && towns.isPending} choices={choices}
            onPick={(c) => pick({ ...value!, place: c.value })}
            onAdd={lists.data?.canAdd ? (name) => { add.reset(); setToAdd(name); } : undefined}
            canAdd={(typed) => !choices.some((c) => isSamePlace(c, typed))}
            empty="Not in the list. Ask Procurement to add it, or leave it empty." />
        </div>
      </div>

      {toAdd && (
        <div role="group" aria-label="Add a place" className="mt-2 space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800">
          <p>Add <span className="font-semibold text-gray-900">{toAdd}</span> to {value?.district}, {value?.state}? Check the spelling: everyone who adds suppliers will see it. Customers never do.</p>
          {add.isError && <p role="alert" className="text-red-700">{errorMessage(add.error, 'Could not add it. Please try again.')}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={add.isPending} onClick={() => add.mutate(toAdd)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {add.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add place
            </button>
            <button type="button" disabled={add.isPending} onClick={() => setToAdd('')} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
          </div>
        </div>
      )}

      {(lists.isError || towns.isError) && (
        <p role="alert" className="mt-1 text-sm text-red-700">Could not load the locations. What is saved stays as it is.{' '}
          <button type="button" className="underline" onClick={() => { if (lists.isError) lists.refetch(); else towns.refetch(); }}>Try again</button></p>
      )}
      <p className="mt-1 text-xs text-gray-600">
        {reads ? <>Customers may see only the city name <span className="font-semibold">{reads}</span>, never the supplier.</> : 'Where their parcels leave from. Leave it empty for a supplier outside India.'}
        {(value || savedCity) && <>{' '}<button type="button" onClick={() => { setToAdd(''); onClear(); }} className="font-medium text-blue-700 underline">Clear location</button></>}
      </p>
    </fieldset>
  );
}
