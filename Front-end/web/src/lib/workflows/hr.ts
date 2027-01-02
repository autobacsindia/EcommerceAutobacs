/** HR's guides. Checked on 2026-12-27 against services/hr. Numbers HR sets itself are called "the usual" and never promised. */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: 'hr' }];
const DAILY = 'Attendance and leave';
const PEOPLE = 'People';
const MONEY = 'Pay';
const SETUP = 'Setup';

const TODAY = { href: '/hr', label: 'Today’s attendance' };
const LEAVE = { href: '/hr/leave', label: 'Leave requests' };
const FIX = { href: '/hr/fixes', label: 'Attendance fixes' };
const EMP = { href: '/hr/employees', label: 'Employees' };
const LOGINS = { href: '/hr/logins', label: 'Logins' };
const PAYROLL = { href: '/hr/payroll', label: 'Payroll' };
const TYPES = { href: '/hr/leave-types', label: 'Leave types' };
const CAL = { href: '/hr/calendar', label: 'Company calendar' };
const JOBS = { href: '/hr/careers', label: 'Careers' };

export const HR_WORKFLOWS: Workflow[] = [
  {
    id: 'check-attendance', title: 'Check today’s attendance', group: DAILY, icon: 'clock', for: ALL, page: '/hr',
    summary: 'Every morning: who is in, late or away.',
    keywords: 'present absent late punch today add punch',
    steps: [
      { title: 'Open the HR panel', icon: 'home', link: TODAY, do: ['Look at the numbers at the top: at work, late, on leave, not in yet.', 'Press a number to see the names.'] },
      { title: 'Call who is missing', icon: 'phone', link: TODAY, do: ['Someone is not in and not on leave? Call them.'] },
      { title: 'Could not clock in?', icon: 'edit', link: EMP, do: ['Open the person in **Employees** and press **Add a punch**. Type the time and the reason.', 'A time is wrong? Press **Change** on that day, put it right and say why. The first entry stays in the history.'], notes: [{ kind: 'stop', text: 'You cannot change your own attendance. Another HR person or the admin does it.' }] },
      { title: 'Clear what needs review', icon: 'warn', link: FIX, do: ['Open **Attendance fixes** and decide each one.'] },
    ],
  },
  {
    id: 'approve-leave', title: 'Decide a leave request', group: DAILY, icon: 'calendar', for: ALL, page: '/hr/leave',
    summary: 'The team head says yes first. You give the last yes.',
    keywords: 'leave approve reject clash certificate balance',
    steps: [
      { title: 'The person asks', icon: 'phone', by: 'Employee', do: ['They ask in the RV Team app.'] },
      { title: 'Their head decides', icon: 'decide', by: 'Team head', do: ['It comes to you after their yes.'], notes: [{ kind: 'rule', text: 'This step is skipped if the person is a head or the team has no head.' }] },
      { title: 'Open Leave requests', icon: 'inbox', link: LEAVE, do: ['Open **Leave requests** and read the days, the reason and the balance.'], notes: [{ kind: 'time', text: 'Answer within 1 office day.' }] },
      { title: 'Decide', icon: 'approve', link: LEAVE, do: ['Approve it, or reject it with a reason.'], choices: [{ when: 'It says “Team clash”', then: 'Someone in the same team is away that day. Only the admin can approve it.' }, { when: 'It needs a medical certificate', then: 'Ask for it. You cannot approve before it is added.' }, { when: 'It is your own', then: 'Another HR person or the admin decides.' }] },
      { title: 'It is done', icon: 'check', by: 'The system', do: ['The days leave their balance and the person gets a message on the phone.'] },
    ],
  },
  {
    id: 'approve-work-from-home', title: 'Work from home and on-duty', group: DAILY, icon: 'home', for: ALL, page: '/hr/leave',
    summary: 'One person, or the whole office on one day.',
    keywords: 'wfh on duty home everyone office closed bulk',
    steps: [
      { title: 'See the requests', icon: 'inbox', link: LEAVE, do: ['Open **Leave requests** and go to **Work from home and on-duty requests**.'], notes: [{ kind: 'rule', text: 'Work from home comes straight to HR. On-duty comes after the team head’s yes.' }] },
      { title: 'Decide early', icon: 'approve', link: LEAVE, do: ['Approve, or reject with a reason.'], notes: [{ kind: 'time', text: 'Decide before the day starts. Until you approve, the person cannot clock in from home.' }] },
      { title: 'Add it for one person', icon: 'user', link: EMP, do: ['Open the person in **Employees** and press **Add work from home**. It is approved at once.'] },
      { title: 'Add it for many people', icon: 'users', link: CAL, do: ['Open the company calendar, press **Create**, then **Work from home**.', 'Pick the days, write the reason and tick the people.'], notes: [{ kind: 'tip', text: 'Example: the office is being painted on Friday. Tick everyone once.' }, { kind: 'rule', text: 'They must still clock in and out. Sundays and holidays are left out.' }] },
    ],
  },
  {
    id: 'fix-attendance', title: 'Fix attendance mistakes', group: DAILY, icon: 'edit', for: ALL, page: '/hr/fixes',
    summary: 'Forgotten punches and photos that did not match.',
    keywords: 'missed clock out correction held punch face photo',
    steps: [
      { title: 'Open Attendance fixes', icon: 'inbox', link: FIX, do: ['There are two lists: days people asked to fix, and clock-ins that are held.'] },
      { title: 'A day to fix', icon: 'calendar', link: FIX, do: ['Read the time and the reason. Approve it, or reject it with a reason.'], notes: [{ kind: 'rule', text: 'No team head is asked. HR decides alone.' }] },
      { title: 'A held clock-in', icon: 'eye', link: FIX, do: ['Press **See photo**. Is it the same person?', 'Accept or reject it.'], notes: [{ kind: 'rule', text: 'It does not count until you accept it.' }] },
      { title: 'Finish before payroll', icon: 'lock', link: FIX, do: ['Clear both lists before you prepare the month.'], notes: [{ kind: 'stop', text: 'A month that is locked for pay cannot change.' }] },
    ],
  },
  {
    id: 'read-attendance-reports', title: 'Read late marks and alarm reasons', group: DAILY, icon: 'chart', for: ALL, page: '/hr/late-early',
    summary: 'Two pages to read. Nothing to decide there.',
    keywords: 'late early report marks csv alarm reason no answer',
    steps: [
      { title: 'Open the report', icon: 'chart', link: { href: '/hr/late-early', label: 'Late & early report' }, do: ['Open **Late & early report** and pick the month.', 'Press **Download CSV** if you need a file.'], notes: [{ kind: 'rule', text: 'Coming late is 1 mark. Leaving early is 1 mark. The marks can reduce the pay; **Attendance rules** shows how many.' }] },
      { title: 'Read the reasons', icon: 'chat', link: { href: '/hr/reasons', label: 'Alarm reasons' }, do: ['Open **Alarm reasons** to see what people answered when the phone rang.'], notes: [{ kind: 'rule', text: 'A reason changes nothing by itself. The late mark stays.' }] },
      { title: 'Talk to the person', icon: 'users', link: TODAY, do: ['The same person is late often? Talk to them and their head before the month ends.'] },
    ],
  },

  {
    id: 'add-an-employee', title: 'Add a new employee', group: PEOPLE, icon: 'plus', for: ALL, page: '/hr/employees',
    summary: 'From the login to the first payslip.',
    keywords: 'joining onboarding new staff profile documents face',
    steps: [
      { title: 'Press Add employee', icon: 'plus', link: EMP, do: ['Open **Employees** and press **Add employee**.', 'They already have a staff login? Press **Choose from staff** to join it.'] },
      { title: 'Make the login', icon: 'lock', link: EMP, do: ['No login yet? On their page, under **App login**, press **Create login**.'], notes: [{ kind: 'rule', text: 'The first password shows only once. Give it to them straight away.' }] },
      { title: 'Fill the profile', icon: 'edit', link: EMP, do: ['Add the job, shift, work site, emergency contact, ID and bank details.'] },
      { title: 'Finish the onboarding list', icon: 'list', link: EMP, do: ['Tick each item: offer letter, PAN, bank, face, welcome call.', 'Upload the documents and add the salary.'] },
      { title: 'Set the status to Active', icon: 'check', link: EMP, do: ['Do this on the day they start.'], notes: [{ kind: 'stop', text: 'A person who stays on “Joining” is left out of payroll, and nobody warns you.' }] },
    ],
  },
  {
    id: 'employee-leaves', title: 'When an employee leaves', group: PEOPLE, icon: 'handshake', for: ALL, page: '/hr/employees',
    summary: 'From the resignation to the last pay.',
    keywords: 'resign exit last day notice left handover',
    steps: [
      { title: 'Record it', icon: 'edit', link: EMP, do: ['Open the person and press **Record a resignation**. Add the reason, the last day and the things to hand back.'] },
      { title: 'Their work moves on', icon: 'move', link: { href: '/team/handover', label: 'Handover' }, do: ['On **Handover**, name who takes over and press **Start handover**. Tasks, leads and quotations move together.', 'Their team head can see the page and tells you who it should be.'] },
      { title: 'Collect the things', icon: 'box', link: EMP, do: ['Tick each item when it comes back.'] },
      { title: 'Mark as left', icon: 'check', link: EMP, do: ['On the last day press **Mark as left**. The profile can then only be read.'] },
      { title: 'The login closes by itself', icon: 'lock', do: ['Their staff login switches off the day after the last day.'], notes: [{ kind: 'rule', text: 'To end it sooner, open **Logins** and press **Pause** or **Remove access**.' }] },
      { title: 'Last pay', icon: 'money', link: PAYROLL, do: ['The normal payroll pays up to the last day. Add leave payout or deductions as extra lines.'], notes: [{ kind: 'rule', text: 'The system does not work out a final settlement.' }] },
    ],
  },
  {
    id: 'manage-a-login', title: 'Change a password or someone’s access', group: PEOPLE, icon: 'lock', for: ALL, page: '/hr/logins',
    summary: 'New password, pause, remove, give back.',
    keywords: 'forgot password reset username pause block sign out lost phone access role team',
    steps: [
      { title: 'Find the person', icon: 'users', link: LOGINS, do: ['Open **Logins**, search the name and press **Manage**.'] },
      { title: 'Choose what to do', icon: 'edit', link: LOGINS, do: ['**New password**: they forgot it.', '**Sign out everywhere**: they lost a phone.', '**Pause**: stop them for now. **Remove access**: they have left.'], notes: [{ kind: 'rule', text: 'Nobody can look up an old password. A new one shows only once.' }, { kind: 'stop', text: 'Only an Admin can change an Admin’s login.' }] },
      { title: 'Check who did what', icon: 'list', link: { href: '/hr/history', label: 'HR history' }, do: ['Every change is listed in **HR history**, with who made it and when.'] },
    ],
  },
  {
    id: 'post-announcement', title: 'Post an announcement', group: PEOPLE, icon: 'megaphone', for: ALL, page: '/hr/announcements',
    summary: 'A message to everyone, a team or some people.',
    keywords: 'notice message staff who saw pin',
    steps: [
      { title: 'Write it', icon: 'edit', link: { href: '/hr/announcements', label: 'Announcements' }, do: ['Open **Announcements** and press **New announcement**. Write a clear title and message.'] },
      { title: 'Choose who sees it', icon: 'users', link: { href: '/hr/announcements', label: 'Announcements' }, do: ['Everyone, some teams, or chosen people. You can add one file.'] },
      { title: 'Post it', icon: 'send', link: { href: '/hr/announcements', label: 'Announcements' }, do: ['Read it once more, then press **Post announcement**.'], notes: [{ kind: 'rule', text: 'Each person gets one phone message. Editing it later sends nothing new.' }] },
      { title: 'See who read it', icon: 'eye', link: { href: '/hr/announcements', label: 'Announcements' }, do: ['Press **Who saw it** and remind the others.'] },
    ],
  },
  {
    id: 'hire-someone', title: 'Post a job and handle applications', group: PEOPLE, icon: 'search', for: ALL, page: '/hr/careers',
    summary: 'From the open role to the new employee.',
    keywords: 'careers recruitment role applicant interview resume hire',
    steps: [
      { title: 'Create the role', icon: 'plus', link: JOBS, do: ['Open **Careers** and press **New Role**. Fill the title, department and details.'], notes: [{ kind: 'rule', text: 'The status “Open (live)” shows it on the website at once.' }] },
      { title: 'Read applications', icon: 'file', link: JOBS, do: ['Open the applications. Read the resume, watch the video answers, and set a status.'] },
      { title: 'Write notes', icon: 'edit', link: JOBS, do: ['Add your notes under **Internal notes**. The applicant does not see them.'] },
      { title: 'Answer the person', icon: 'mail', link: JOBS, do: ['Press **Send reply** to email them.'], notes: [{ kind: 'rule', text: 'Changing the status does not send any email.' }] },
      { title: 'Hired?', icon: 'user', link: EMP, do: ['Set the status to hired, then add them as an employee. This does not happen by itself.'] },
    ],
  },
  {
    id: 'plan-company-calendar', title: 'Keep the company calendar', group: PEOPLE, icon: 'calendar', for: ALL, page: '/team/company-calendar',
    summary: 'Holidays, HR events, home days and the salary date.',
    keywords: 'event holiday training interview salary date',
    steps: [
      { title: 'Open it', icon: 'calendar', link: CAL, do: ['Press the calendar icon at the top of the HR panel.'] },
      { title: 'Press Create', icon: 'plus', link: CAL, do: ['Choose an HR event, a holiday, or work from home.', 'Choose who it is for, and save.'], notes: [{ kind: 'rule', text: 'Team meetings are added by each team head.' }] },
      { title: 'Move the salary date', icon: 'money', link: CAL, do: ['Press the salary date, then **Change this month**.'], notes: [{ kind: 'rule', text: 'This only shows the date to staff. It does not pay anyone.' }] },
    ],
  },

  {
    id: 'set-a-salary', title: 'Set or raise a salary', group: MONEY, icon: 'money', for: ALL, page: '/hr/employees',
    summary: 'The old salary stays in the history.',
    keywords: 'salary raise increment basic pf esi',
    steps: [
      { title: 'Be sure of the amount', icon: 'shield', link: EMP, do: ['Check the new amount and the month it starts.'], notes: [{ kind: 'rule', text: 'Nobody is asked to approve a salary change. The admin sees it only when approving the payroll.' }, { kind: 'tip', text: 'So agree on it with the admin before you type it.' }] },
      { title: 'Open the person', icon: 'user', link: EMP, do: ['Go to the **Salary** card and press **Add salary** or **New salary**.'] },
      { title: 'Fill it', icon: 'edit', link: EMP, do: ['Choose the month it starts. Fill the lines and write why.', 'Press **Save salary**.'], notes: [{ kind: 'stop', text: 'You cannot set your own salary.' }] },
      { title: 'Check it', icon: 'eye', link: PAYROLL, do: ['In the next payroll, open the person and press **Explain** to see how it was worked out.'] },
    ],
  },
  {
    id: 'run-payroll', title: 'Run the monthly payroll', group: MONEY, icon: 'calculator', for: ALL, page: '/hr/payroll',
    summary: 'You prepare and lock. The admin approves. Then it is paid.',
    keywords: 'salary month payslip lock prepare approve bonus deduction',
    steps: [
      { title: 'Clear everything first', icon: 'list', link: FIX, do: ['Decide all leave, home days and attendance fixes of the month.'], notes: [{ kind: 'stop', text: 'The system lets you lock with open items. They would then be missing from the pay.' }] },
      { title: 'Prepare', icon: 'calculator', link: PAYROLL, do: ['When the month is over, open **Payroll** and press **Prepare**. It is only a draft.'] },
      { title: 'Check each person', icon: 'eye', link: PAYROLL, do: ['Read who is left out, and why.', 'Also check that no new person is still on “Joining”.'] },
      { title: 'Add extra lines', icon: 'plus', link: PAYROLL, do: ['Press **Add bonus / deduction** for Roav Points, arrears or an advance.', 'After any change press **Recalculate**.'] },
      { title: 'Lock and send', icon: 'lock', link: PAYROLL, do: ['Press **Check and lock** and confirm. The admin is asked.'], notes: [{ kind: 'rule', text: 'Found a mistake? **Unlock** with a reason, correct it, and lock again.' }] },
      { title: 'The admin approves', icon: 'approve', by: 'Admin', do: ['Payslips go to the app, and each salary becomes a payment request.'], notes: [{ kind: 'stop', text: 'After this, corrections go into the next month.' }] },
      { title: 'Salaries are paid', icon: 'bank', by: 'Accounts, then admin', do: ['Accounts approves each request and the admin pays.'] },
    ],
  },

  {
    id: 'set-up-leave', title: 'Set up leave types and close the year', group: SETUP, icon: 'settings', for: ALL, page: '/hr/leave-types',
    summary: 'How many days people get, and what carries over.',
    keywords: 'casual sick earned comp-off year end carry forward',
    steps: [
      { title: 'Add the types', icon: 'plus', link: TYPES, do: ['Open **Leave types**. Press **Add standard leave types**, or add your own.'], notes: [{ kind: 'rule', text: 'Leave is given to people by itself. Comp-off comes by itself after work on a holiday.' }] },
      { title: 'Correct one balance', icon: 'edit', link: EMP, do: ['Open the person and press **Correct a balance**, with a reason.'] },
      { title: 'Before you close the year', icon: 'list', link: LEAVE, do: ['Decide all waiting leave of the old year.'] },
      { title: 'Close the year', icon: 'lock', link: TYPES, do: ['From 1 January, look at the year-end preview, check every line, and only then close it.'], notes: [{ kind: 'stop', text: 'Closing cannot be undone. Days above the limit are lost.' }] },
    ],
  },
  {
    id: 'set-holidays-and-rules', title: 'Set holidays, work times and sites', group: SETUP, icon: 'settings', for: ALL, page: '/hr/holidays',
    summary: 'These settings change everyone’s attendance and pay.',
    keywords: 'holiday shift grace late rule site location settings',
    steps: [
      { title: 'Add the holidays', icon: 'calendar', link: { href: '/hr/holidays', label: 'Holidays' }, do: ['Open **Holidays** and press **Add holiday**. Do it before the year starts.'], notes: [{ kind: 'stop', text: 'Removing a past holiday can turn that day into an absent day.' }] },
      { title: 'Set the work times', icon: 'clock', link: { href: '/hr/rules', label: 'Attendance rules' }, do: ['Open **Attendance rules**. Set the grace time and half day, then save.'] },
      { title: 'Set the places', icon: 'map', link: { href: '/hr/settings', label: 'Work sites & settings' }, do: ['Open **Work sites & settings** and press **Add site**. People can clock in only inside the circle.'] },
      { title: 'Tell the staff', icon: 'megaphone', link: { href: '/hr/announcements', label: 'Announcements' }, do: ['Post an announcement before a rule changes.'], notes: [{ kind: 'rule', text: 'Changes work at once for every month that is not locked. Nobody approves them, so check twice.' }] },
    ],
  },
];
