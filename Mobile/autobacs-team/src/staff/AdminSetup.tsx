/** An Admin with no employee record yet: one tap makes their own, with no clock-in, and the whole app opens. Nobody has to ask HR. */
import { controlApi, errorMessage, staffAdminApi } from '../api';
import { Note } from '../calendar/ui';
import { istDate } from '../lib/dates';
import { Button, T } from '../ui';
import { useSend } from './useSend';

async function setUpMe(): Promise<void> {
  const me = (await controlApi.logins('current')).find((l) => l.isSelf);
  if (!me) throw new Error('Could not find your login. Please try again.');
  if (me.employee) return; // made on another phone meanwhile
  const made = await staffAdminApi.createEmployee({ name: me.name, phone: me.phone, user: me.id, status: 'active', joinDate: istDate() });
  await staffAdminApi.updateEmployee(made.id, made.rev ?? 0, { clockNeeded: false });
}

export function AdminSetup({ onDone }: { onDone: () => void }) {
  const save = useSend(setUpMe, { success: onDone, error: onDone });
  return (
    <>
      <T>You are signed in as an Admin, but this app needs an employee record to open. Make yours now: no clock-in, no reminders, no salary. You can change it later under All staff.</T>
      {save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Open the app" variant="primary" loading={save.busy} onPress={() => save.send()} />
    </>
  );
}
