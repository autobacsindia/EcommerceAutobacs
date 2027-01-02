/** HR's screens about everyone, in one list. */
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { HrGate } from '../../src/staff/Gate';
import { Card, LinkRow, Screen, T } from '../../src/ui';

const LINKS: { to: Href; label: string; hint: string }[] = [
  { to: '/staff/logins' as Href, label: 'Logins', hint: 'Usernames, passwords, roles and who has access' },
  { to: '/staff/setup-many' as Href, label: 'Set up several people', hint: 'One shift, site or clock-in rule for many' },
  { to: '/staff/payroll' as Href, label: 'Payroll', hint: 'Prepare, check and lock a month' },
  { to: '/staff/board', label: 'Attendance board', hint: 'In, out and hours today' },
  { to: '/staff/alarm-answers', label: 'Alarm answers', hint: 'What people said when the alarm rang' },
  { to: '/staff/late-early', label: 'Late and early', hint: 'Marks and absences for a month' },
  { to: '/staff/comp-off', label: 'Comp-off balances', hint: 'Who has days to take' },
  { to: '/staff/leave-types' as Href, label: 'Leave types', hint: 'Kinds of leave, days a year, give out leave' },
  { to: '/staff/year-end' as Href, label: 'Close the leave year', hint: 'Carry unused days into the new year' },
  { to: '/staff/notices' as Href, label: 'Announcements', hint: 'Post a notice and see who read it' },
  { to: '/staff/careers' as Href, label: 'Careers', hint: 'Applications and open roles' },
  { to: '/holidays', label: 'Holidays and home days', hint: 'Add, change or remove for everyone' },
  { to: '/staff/rules' as Href, label: 'Attendance rules', hint: 'Grace, half day, marks, punctuality bonus' },
  { to: '/staff/sites' as Href, label: 'Work sites and shifts', hint: 'Where and when people clock in' },
  { to: '/staff/hr-settings' as Href, label: 'HR settings', hint: 'Payday, reminders, alarms, breaks' },
];

export default function HrTools() {
  return (
    <HrGate>
      <Screen edges={['bottom']}>
        <Card style={{ paddingVertical: 4 }}>
          {LINKS.map((l, i) => (
            <LinkRow key={l.label} last={i === LINKS.length - 1} label={l.label} onPress={() => router.push(l.to)}>
              <View style={{ flex: 1 }}><T kind="bodyBold">{l.label}</T><T kind="small">{l.hint}</T></View>
            </LinkRow>
          ))}
        </Card>
      </Screen>
    </HrGate>
  );
}
