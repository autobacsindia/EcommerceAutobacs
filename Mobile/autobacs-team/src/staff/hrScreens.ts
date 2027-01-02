/**
 * Every HR screen in the app, in the website's order: what HR decides every day, people and pay,
 * then set-up. One list for the HR tab and "Reports and HR tools". HR and admin logins get the same;
 * the server checks who is asking on every screen.
 */
import type { Href } from 'expo-router';

export type HrLink = { to: Href; label: string; hint: string };

export const HR_LINKS: { title: string; links: HrLink[] }[] = [
  {
    title: 'Every day',
    links: [
      { to: '/approvals' as Href, label: 'Requests to approve', hint: 'Leave, work from home, on-duty, fixes, face checks' },
      { to: '/today' as Href, label: 'Today at work', hint: 'Who is in, late, on leave or not in yet' },
      { to: '/staff/board' as Href, label: 'Attendance board', hint: 'In, out and hours today' },
      { to: '/staff/alarm-answers' as Href, label: 'Alarm answers', hint: 'What people said when the alarm rang' },
      { to: '/staff/late-early' as Href, label: 'Late and early', hint: 'Marks and absences for a month' },
    ],
  },
  {
    title: 'People and pay',
    links: [
      { to: '/staff' as Href, label: 'All staff', hint: 'Details, attendance, leave, salary, documents, leaving' },
      { to: '/staff/edit' as Href, label: 'Add employee', hint: 'Someone new is joining' },
      { to: '/staff/logins' as Href, label: 'Logins', hint: 'Usernames, passwords, roles and who has access' },
      { to: '/staff/payroll' as Href, label: 'Payroll', hint: 'Prepare, check and lock a month' },
      { to: '/staff/comp-off' as Href, label: 'Comp-off balances', hint: 'Who has days to take' },
      { to: '/staff/notices' as Href, label: 'Announcements', hint: 'Post a notice and see who read it' },
      { to: '/staff/careers' as Href, label: 'Careers', hint: 'Applications and open roles' },
      { to: '/staff/history' as Href, label: 'HR history', hint: 'Who changed what, and when' },
    ],
  },
  {
    title: 'Set-up',
    links: [
      { to: '/holidays' as Href, label: 'Holidays and home days', hint: 'Add, change or remove for everyone' },
      { to: '/staff/leave-types' as Href, label: 'Leave types', hint: 'Kinds of leave, days a year, give out leave' },
      { to: '/staff/year-end' as Href, label: 'Close the leave year', hint: 'Carry unused days into the new year' },
      { to: '/staff/rules' as Href, label: 'Attendance rules', hint: 'Grace, half day, marks, punctuality bonus' },
      { to: '/staff/sites' as Href, label: 'Work sites and shifts', hint: 'Where and when people clock in' },
      { to: '/staff/setup-many' as Href, label: 'Set up several people', hint: 'One shift, site or clock-in rule for many' },
      { to: '/staff/hr-settings' as Href, label: 'HR settings', hint: 'Payday, reminders, alarms, breaks' },
    ],
  },
];
