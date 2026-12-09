'use client';

import { formatFitYears, type FitYearInput } from '@/lib/vehicleFitYears';

interface VehicleOption {
  _id: string;
  make: string;
  model: string;
}

interface Props {
  selected: string[];
  vehicles: VehicleOption[];
  value: Record<string, FitYearInput>;
  onChange: (next: Record<string, FitYearInput>) => void;
}

/**
 * Model years for each ticked vehicle on the product editor. Optional: a vehicle
 * left blank shows on the product page without years.
 */
export default function VehicleFitYearsEditor({ selected, vehicles, value, onChange }: Props) {
  if (selected.length === 0) return null;
  const byId = new Map(vehicles.map((v) => [v._id, v]));
  const set = (id: string, patch: Partial<FitYearInput>) =>
    onChange({ ...value, [id]: { ...(value[id] ?? { from: '', to: '' }), ...patch } });

  return (
    <div className="mt-4">
      <h3 className="text-base font-semibold mb-1">Model years</h3>
      <p className="text-sm text-gray-500 mb-3">
        Which years of each car this part fits. Leave &ldquo;To&rdquo; empty for &ldquo;onwards&rdquo;
        (e.g. Fortuner 2016 onwards). Leave both empty if you are not sure.
      </p>
      <div className="space-y-2">
        {selected.map((id) => {
          const v = byId.get(id);
          const name = v ? `${v.make} ${v.model}` : 'Vehicle';
          const input = value[id] || { from: '', to: '' };
          const preview = formatFitYears({
            yearFrom: /^\d{4}$/.test(input.from.trim()) ? Number(input.from) : null,
            yearTo: /^\d{4}$/.test(input.to.trim()) ? Number(input.to) : null,
          });
          return (
            <div key={id} className="flex flex-wrap items-center gap-2">
              <span className="w-full sm:w-56 text-sm text-gray-700">{name}</span>
              <label className="text-sm text-gray-500" htmlFor={`fit-from-${id}`}>From</label>
              <input
                id={`fit-from-${id}`}
                inputMode="numeric"
                maxLength={4}
                placeholder="2016"
                value={input.from}
                onChange={(e) => set(id, { from: e.target.value.replace(/\D/g, '') })}
                className="w-20 px-2 py-1 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <label className="text-sm text-gray-500" htmlFor={`fit-to-${id}`}>To</label>
              <input
                id={`fit-to-${id}`}
                inputMode="numeric"
                maxLength={4}
                placeholder="onwards"
                value={input.to}
                onChange={(e) => set(id, { to: e.target.value.replace(/\D/g, '') })}
                className="w-24 px-2 py-1 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {preview && <span className="text-xs text-gray-500">Shows as: {preview}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
