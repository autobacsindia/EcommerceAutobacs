/** HR adds a person, or changes one (?id=). The same fields as the website. PAN, Aadhaar, account and UPI go one way: only their last 4 ever come back. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, staffAdminApi, type Employee, type StaffLogin } from '../../src/api';
import { OptionField } from '../../src/calendar/OptionField';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { istDate } from '../../src/lib/dates';
import { useStaffChanged } from '../../src/staff/changed';
import { useAttendanceChoices } from '../../src/staff/choices';
import { canSetStatus, employeeFields, employeeInput, employeeProblem, type EmployeeFields } from '../../src/staff/employeeForm';
import { loginLine } from '../../src/staff/forms';
import { HrGate } from '../../src/staff/Gate';
import { LoginPicker } from '../../src/staff/LoginPicker';
import { unsureText } from '../../src/staff/notices';
import { BLOOD_GROUPS, CLOCK_LABEL, dateWithYear, EMPLOYMENT_LABEL, GENDER_LABEL, MARITAL_LABEL, shiftLabel, type ClockMode } from '../../src/staff/profile';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Row, Screen, SkeletonList, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';

export default function StaffEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <HrGate>
      <Stack.Screen options={{ title: id ? 'Change details' : 'Add employee' }} />
      <Screen edges={['bottom']}>{id ? <Existing id={id} /> : <NewPerson />}</Screen>
    </HrGate>
  );
}

function Existing({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['staff', id, 'profile'], queryFn: () => api.staffMember(id) });
  // The record HR started from is kept, so a refresh behind the form never resets it. If
  // someone else saved first the server refuses this version, and nothing is overwritten.
  const [start, setStart] = useState<Employee | null>(null);
  if (!start && q.data && !q.isFetching) setStart(q.data);
  if (start) return <Form before={start} />;
  return q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <SkeletonList rows={6} />;
}

function NewPerson() {
  const [picking, setPicking] = useState(false);
  const [login, setLogin] = useState<StaffLogin | null>(null);
  return (
    <>
      <T kind="small">They get an employee code and the joining checklist.</T>
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Already works here?</T>
        {picking ? (
          <LoginPicker busy={false} onPick={(l) => { setLogin(l); setPicking(false); }} onCancel={() => setPicking(false)} />
        ) : login ? (
          <Row>
            <View style={{ flex: 1 }}><T kind="bodyBold">{login.name}</T><T kind="small">{`${loginLine(login)} · will use this login in the app`}</T></View>
            <Button label="Remove" variant="ghost" onPress={() => setLogin(null)} />
          </Row>
        ) : (
          <>
            <T kind="small">Pick their staff login. Their name is filled in and they can use the app right away.</T>
            <Button label="Choose from staff" onPress={() => setPicking(true)} />
          </>
        )}
      </Card>
      <Form key={login?.id ?? 'new'} login={login ?? undefined} />
    </>
  );
}

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const orBlank = (list: { value: string; label: string }[]) => [{ value: '', label: 'Not added' }, ...list];

function Form({ before, login }: { before?: Employee; login?: StaffLogin }) {
  const [f, setF] = useState<EmployeeFields>(() => ({ ...employeeFields(before), ...(login ? { name: login.name, workEmail: login.email } : {}) }));
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState('');
  const choices = useAttendanceChoices();
  const qc = useQueryClient();
  const changed = useStaffChanged(before?.id ?? '');
  const set = (patch: Partial<EmployeeFields>) => setF((was) => ({ ...was, ...patch }));
  const text = (label: string, key: 'name' | 'designation' | 'phone' | 'workEmail' | 'guardianName' | 'altPhone' | 'personalEmail' | 'address' | 'permanentAddress' | 'education' | 'experience' | 'emergencyName' | 'emergencyRelation' | 'emergencyPhone', maxLength: number, kind?: 'phone' | 'email' | 'long') => (
    <Field label={label} value={f[key]} onChangeText={(v) => set({ [key]: v })} maxLength={maxLength} multiline={kind === 'long'}
      keyboardType={kind === 'phone' ? 'phone-pad' : kind === 'email' ? 'email-address' : 'default'} autoCapitalize={kind === 'email' ? 'none' : 'sentences'} autoCorrect={kind === 'long'} />
  );
  // Numbers that must not be learnt by the keyboard or offered by the phone's autofill.
  const number = (label: string, key: 'pan' | 'aadhaar' | 'uan' | 'esicNumber' | 'bankAccount' | 'bankIfsc' | 'upi', maxLength: number, hint = '', kind: 'digits' | 'capitals' | 'plain' = 'digits') => (
    <View style={{ gap: 4 }}>
      <Field label={label} value={f[key]} onChangeText={(v) => set({ [key]: v })} maxLength={maxLength} keyboardType={kind === 'digits' ? 'number-pad' : 'default'}
        autoCapitalize={kind === 'capitals' ? 'characters' : 'none'} autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no" textContentType="none" />
      {hint ? <T kind="caption">{hint}</T> : null}
    </View>
  );
  const onFile = (last4?: string) => (last4 ? `On file: •••• ${last4}. Type a new one only to replace it.` : '');
  const date = (label: string, key: 'joinDate' | 'confirmationDate' | 'dob') => (
    <View style={{ gap: 4 }}>
      <DateField label={label} value={f[key]} show={dateWithYear} onChange={(v) => set({ [key]: v })} />
      {f[key] ? <Button label={`Clear ${label.toLowerCase()}`} variant="ghost" onPress={() => set({ [key]: '' })} /> : null}
    </View>
  );

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => {
      const input = employeeInput(f, before);
      return before ? staffAdminApi.updateEmployee(before.id, before.rev ?? 0, input) : staffAdminApi.createEmployee(login ? { ...input, user: login.id } : input);
    },
    onSuccess: (saved) => {
      if (before) { changed(); router.back(); return; }
      void qc.invalidateQueries({ queryKey: ['staff'] });
      router.replace({ pathname: '/staff/[id]', params: { id: saved.id, name: saved.name } });
    },
    onError: (err) => {
      void qc.invalidateQueries({ queryKey: before ? ['staff', before.id] : ['staff', 'list'] });
      setProblem((before ? null : unsureText(err, 'All staff')) ?? errorMessage(err));
    },
  });
  const submit = () => { const p = employeeProblem(f, before); setProblem(p); if (!p && !save.isPending) save.mutate(); };

  const shifts = choices.shifts.filter((s) => s.active || s.id === f.shift);
  const shiftOptions = [
    { value: '', label: 'The usual shift' },
    ...(f.shift && !shifts.some((s) => s.id === f.shift) ? [{ value: f.shift, label: 'Current shift' }] : []),
    ...shifts.map((s) => ({ value: s.id, label: shiftLabel(s) })),
  ];
  const sites = choices.sites.filter((s) => s.active || f.workSites.includes(s.id));

  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <T kind="label">Job</T>
        {text('Full name (required)', 'name', 120)}
        {text('Designation', 'designation', 120)}
        {text('Phone', 'phone', 20, 'phone')}
        {text('Work email', 'workEmail', 200, 'email')}
        {date('Joining date', 'joinDate')}
        {date('Confirmation date', 'confirmationDate')}
        <T kind="caption">Confirmation is when probation ended or will end.</T>
        <OptionField label="Employment type" value={f.employmentType} options={options(EMPLOYMENT_LABEL)} onChange={(employmentType) => set({ employmentType })} />
        {canSetStatus(before) ? (
          <>
            <OptionField label="Status" value={f.status} options={[{ value: 'onboarding', label: 'Joining (onboarding)' }, { value: 'active', label: 'Active' }]} onChange={(status) => set({ status })} />
            <T kind="caption">Notice and leaving are set under Leaving on their page, not here.</T>
          </>
        ) : null}
        <T kind="small">Reports to</T>
        {picking ? (
          <LoginPicker anyLogin busy={false} onPick={(l) => { set({ manager: l.id, managerName: l.name }); setPicking(false); }} onCancel={() => setPicking(false)} />
        ) : (
          <>
            <T kind="bodyBold">{f.manager ? f.managerName || 'Someone who has left' : 'Their team head'}</T>
            <Row>
              <Button label="Choose manager" onPress={() => setPicking(true)} style={{ flex: 1 }} />
              {f.manager ? <Button label="Clear manager" onPress={() => set({ manager: '', managerName: '' })} style={{ flex: 1 }} /> : null}
            </Row>
          </>
        )}
      </Card>

      <Card style={{ gap: spacing.md }}>
        <T kind="label">Attendance</T>
        {choices.failed ? <Note>Could not load the sites and shifts. What is set now stays as it is.</Note> : (
          <>
            <OptionField label="Shift" value={f.shift} options={shiftOptions} onChange={(shift) => set({ shift })} />
            {before && f.shift !== (before.shift ?? '') ? (
              <>
                <DateField label="First day on this shift" value={f.shiftFrom || istDate()} show={dateWithYear} onChange={(shiftFrom) => set({ shiftFrom })} />
                {f.shiftFrom && f.shiftFrom < istDate() ? <T kind="caption">This day is in the past: late marks since then are worked out again with the new times.</T> : null}
              </>
            ) : null}
            <T kind="small">Work sites (none ticked = any active site)</T>
            <Picks>{sites.map((s) => <Pick key={s.id} box label={s.name} on={f.workSites.includes(s.id)} onPress={() => set({ workSites: f.workSites.includes(s.id) ? f.workSites.filter((x) => x !== s.id) : [...f.workSites, s.id] })} />)}</Picks>
          </>
        )}
        <OptionField<ClockMode> label="How they clock in" value={f.clock} options={options(CLOCK_LABEL) as { value: ClockMode; label: string }[]} onChange={(clock) => set({ clock })} />
        <T kind="caption">For a work-from-home day, add it on their page instead.</T>
      </Card>

      <Card style={{ gap: spacing.md }}>
        <T kind="label">Personal</T>
        {date('Date of birth', 'dob')}
        <OptionField label="Gender" value={f.gender} options={orBlank(options(GENDER_LABEL))} onChange={(gender) => set({ gender })} />
        <OptionField label="Blood group" value={f.bloodGroup} options={orBlank(BLOOD_GROUPS.map((v) => ({ value: v, label: v })))} onChange={(bloodGroup) => set({ bloodGroup })} />
        <OptionField label="Marital status" value={f.maritalStatus} options={orBlank(options(MARITAL_LABEL))} onChange={(maritalStatus) => set({ maritalStatus })} />
        {text('Father’s, mother’s or spouse’s name', 'guardianName', 120)}
        {text('Other phone', 'altPhone', 20, 'phone')}
        {text('Personal email', 'personalEmail', 200, 'email')}
        {text('Current address', 'address', 500, 'long')}
        {text('Permanent address', 'permanentAddress', 500, 'long')}
        {text('Education', 'education', 300)}
        {text('Past experience', 'experience', 1000, 'long')}
      </Card>

      <Card style={{ gap: spacing.md }}>
        <T kind="label">Emergency contact</T>
        {text('Contact name', 'emergencyName', 120)}
        {text('Relation', 'emergencyRelation', 40)}
        {text('Contact phone', 'emergencyPhone', 20, 'phone')}
      </Card>

      <Card style={{ gap: spacing.md }}>
        <T kind="label">ID, PF and bank</T>
        <T kind="caption">PAN, account number and UPI ID are stored encrypted. Only the last 4 digits are shown again.</T>
        {number('PAN', 'pan', 12, onFile(before?.panLast4), 'capitals')}
        {number('Aadhaar', 'aadhaar', 14, before?.aadhaarLast4 ? `On file: •••• ${before.aadhaarLast4}. Only the last 4 digits are kept.` : 'Only the last 4 digits are kept.')}
        {number('UAN (PF)', 'uan', 14)}
        {number('ESIC number', 'esicNumber', 20)}
        <OptionField<'new' | 'old'> label="Tax regime" value={f.taxRegime} options={[{ value: 'new', label: 'New' }, { value: 'old', label: 'Old' }]} onChange={(taxRegime) => set({ taxRegime })} />
        <Field label="Account holder name" value={f.bankHolder} onChangeText={(bankHolder) => set({ bankHolder })} maxLength={120} autoCorrect={false} />
        {number('Bank account number', 'bankAccount', 22, onFile(before?.bank?.accountLast4))}
        {number('IFSC', 'bankIfsc', 11, '', 'capitals')}
        {number('UPI ID', 'upi', 200, before?.bank?.hasUpi ? 'A UPI ID is on file. Type a new one only to replace it.' : '', 'plain')}
      </Card>

      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Button label={before ? 'Save changes' : 'Add employee'} variant="primary" loading={save.isPending} onPress={submit} />
    </>
  );
}
