'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, UserCheck } from 'lucide-react';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import type { EmployeeInput, StaffLogin } from '@/lib/hr/types';
import EmployeeForm from './EmployeeForm';
import { LoginPicker, loginLine } from './LoginLink';
import { HrPageHeader, hrBtnGhost, hrBtnPrimary, hrCard } from './HrStates';

/**
 * Add employee. Someone who already has a staff login is picked first: their
 * name is filled in and the new profile is linked to that login, so they can
 * use the app straight away. A brand-new hire skips the picker.
 */
export default function NewEmployee() {
  const router = useRouter();
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const [login, setLogin] = useState<StaffLogin | null>(null);

  const create = async (input: EmployeeInput) => {
    const { employee } = await hrApi.createEmployee(login ? { ...input, user: login.id } : input);
    qc.setQueryData(hrKeys.employee(employee.id), { employee });
    qc.invalidateQueries({ queryKey: hrKeys.employees() });
    qc.invalidateQueries({ queryKey: [...hrKeys.all, 'logins'] });
    router.push(`/hr/employees/${employee.id}`);
  };

  return (
    <div className="max-w-3xl">
      <Link href="/hr/employees" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All employees</Link>
      <HrPageHeader title="Add employee" sub="They get an EMP code and the onboarding checklist." />

      <section className={`${hrCard} mb-4 p-4`} aria-labelledby="hr-existing">
        <h2 id="hr-existing" className="mb-1 font-bold text-gray-900">Already works here?</h2>
        {picking ? (
          <LoginPicker busy={false} onPick={(l) => { setLogin(l); setPicking(false); }} onCancel={() => setPicking(false)} />
        ) : login ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <UserCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-gray-900">{login.name}</span>
                <span className="block truncate text-xs text-gray-500">{loginLine(login)} · will use this login in the app</span>
              </span>
            </div>
            <button type="button" className={hrBtnGhost} onClick={() => setLogin(null)}>Remove</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-500">Pick their staff login. Their name is filled in and they can use the app right away.</p>
            <button type="button" className={hrBtnPrimary} onClick={() => setPicking(true)}>Choose from staff</button>
          </div>
        )}
      </section>

      <div className={`${hrCard} p-4`}>
        <EmployeeForm
          key={login?.id ?? 'new'}
          defaults={login ? { name: login.name, workEmail: login.email } : undefined}
          submitLabel="Add employee"
          onSubmit={create}
          onCancel={() => router.push('/hr/employees')}
        />
      </div>
    </div>
  );
}
