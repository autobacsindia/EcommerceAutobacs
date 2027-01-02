'use client';

import { generateTempPassword } from '@/lib/staffPassword';
import { hrBtnGhost, hrInput } from './HrStates';

/** A new password, typed or made up. In plain sight on purpose: it is about to be read out to someone. */
export default function PasswordField({ value, onChange, disabled, label = 'New password' }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label?: string;
}) {
  return (
    <div className="flex items-end gap-2 sm:col-span-2">
      <label className="block min-w-0 flex-1 text-sm"><span className="mb-1 block font-medium text-gray-700">{label}</span>
        <input className={`${hrInput} font-mono`} value={value} minLength={8} maxLength={72} autoComplete="new-password" disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      </label>
      <button type="button" className={hrBtnGhost} disabled={disabled} onClick={() => onChange(generateTempPassword())}>Make one</button>
    </div>
  );
}
