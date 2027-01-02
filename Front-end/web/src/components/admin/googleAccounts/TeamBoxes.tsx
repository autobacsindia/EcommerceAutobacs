import { STAFF_TEAM_OPTIONS, type StaffTeam } from '@/lib/staffTeams';

export default function TeamBoxes({ value, onChange }: { value: StaffTeam[]; onChange: (v: StaffTeam[]) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-gray-900">Teams that may use it</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
        {STAFF_TEAM_OPTIONS.map((t) => (
          <label key={t.value} className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={value.includes(t.value)} onChange={(e) => onChange(e.target.checked ? [...value, t.value] : value.filter((x) => x !== t.value))} />
            {t.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
