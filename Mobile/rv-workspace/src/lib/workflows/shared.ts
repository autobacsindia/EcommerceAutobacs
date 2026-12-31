// COPY of Front-end/web/src/lib/workflows/shared.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/**
 * Guides every team shares, and those every team head shares. Checked against the code on
 * 2026-12-27 (tasks: staffTasks services; hot soup: config/hotSoup.js, config/followUp.js;
 * leave and attendance: services/hr). RV Team is the phone app: its own words are in
 * “quotes”, not **bold**, because the wording test reads only the website.
 */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: '*' }];
const HEADS: Audience[] = [{ team: '*', only: 'head' }];

const DAILY = 'Every day, for everyone';
const SELF = 'Your time, leave and pay';
const LEARN = 'Learn and get help';
const HEAD_GROUP = 'For team heads';

const TASKS = { href: '/team/tasks', label: 'Tasks' };
const SOUP = { href: '/team/hot-soup', label: 'Hot soup' };
const CHAT = { href: '/team/chat', label: 'Team chat' };
const PAYMENTS = { href: '/team/payments', label: 'Payments' };
const PROBLEMS = { href: '/team/problems', label: 'Problems' };
const LESSONS = { href: '/team/lessons', label: 'Lessons' };
const TRAINING = { href: '/team/training', label: 'Training' };
const APPROVALS = { href: '/team/approvals', label: 'Approvals' };
const MEMBERS = { href: '/team/members', label: 'My team' };
const HANDOVER = { href: '/team/handover', label: 'Handover' };

export const SHARED_WORKFLOWS: Workflow[] = [
  {
    id: 'start-your-day', title: 'Start your day', group: DAILY, icon: 'home', for: ALL, page: '/team',
    summary: 'The same five looks every morning, so nothing is missed.',
    keywords: 'dashboard morning routine new joiner first day',
    steps: [
      { title: 'Clock in', icon: 'clock', do: ['Open the RV Team app on your phone and clock in.'], notes: [{ kind: 'time', text: 'Office hours are 9 AM to 5 PM, Monday to Saturday (10 AM to 6 PM until 31 December 2026).' }] },
      { title: 'Look at the Dashboard', icon: 'home', link: { href: '/team', label: 'Dashboard' }, do: ['Open the panel. The Dashboard shows what waits for you today.'] },
      { title: 'Cool the Hot soup', icon: 'flame', link: SOUP, do: ['Open **Hot soup** and do the hottest item first.'] },
      { title: 'Check your tasks', icon: 'list', link: TASKS, do: ['Open **Tasks** and see what is due today.', 'Move the one you are doing to **In progress**.'] },
      { title: 'Read Team chat', icon: 'chat', link: CHAT, do: ['Answer anyone who mentioned you.', 'Then start your team’s own work from this Workflows page.'] },
    ],
  },
  {
    id: 'hot-soup', title: 'Handle Hot soup', group: DAILY, icon: 'flame', for: ALL, page: '/team/hot-soup',
    summary: 'Hot soup is work whose time is running out. Pass it on before it burns.',
    keywords: 'late overdue delay burning heat reason escalation',
    steps: [
      {
        title: 'See what is hot', icon: 'flame', link: SOUP,
        do: ['Open **Hot soup**. The hottest items are at the top.', 'You see your own items. Team heads: press **Mine** to see only yours.'],
        choices: [
          { when: 'Cool', then: 'Less than half of the time is used. You are fine.' },
          { when: 'Warm', then: 'Half of the time is used. Plan it now.' },
          { when: 'Hot', then: 'The time is over. Do it now.' },
          { when: 'Burning', then: 'Twice the time is used. Do it before anything else.' },
        ],
      },
      { title: 'Do the work', icon: 'rocket', link: SOUP, do: ['Press the arrow on the item. It opens the page where the work is done.', 'Finish the step. The item then leaves your list by itself.'], notes: [{ kind: 'rule', text: 'You cannot tick an item off. It leaves only when the real work is done.' }] },
      { title: 'Stuck? Give a reason', icon: 'edit', link: SOUP, do: ['On a late item, press **Give a reason**.', 'Write the reason, your next step, and when you will follow up.'], screen: { title: 'Hot soup card', items: ['Order waiting for stock', '*Give a reason'] }, notes: [{ kind: 'tip', text: 'Good: “Supplier is closed today. Calling at 11 tomorrow.” Not good: “Will do.”' }] },
      { title: 'Who is told', icon: 'bell', by: 'The system', do: ['You get a reminder when three quarters of the time is used, and again when it is due.', 'If it stays late, your team head is told.'], notes: [{ kind: 'time', text: 'Your head is told 4 office hours after it is due. The admin gets no alert, but can see every late item.' }] },
      { title: 'Work with no owner', icon: 'users', link: SOUP, do: ['Something in your list that nobody took? Do it, or agree in Team chat who will.'], notes: [{ kind: 'rule', text: 'A step with no owner goes to the team head, then to the team’s members. The admin never holds it.' }] },
    ],
  },
  {
    id: 'do-your-task', title: 'Do a task given to you', group: DAILY, icon: 'check', for: ALL, page: '/team/tasks',
    summary: 'From reading it to marking it complete.',
    keywords: 'task update status complete new date comment',
    steps: [
      { title: 'Open the task', icon: 'list', link: TASKS, do: ['Open **Tasks** and stay on **My tasks**.', 'Press the task and read all of it, with the files.'] },
      {
        title: 'Check the date', icon: 'calendar', link: TASKS, do: ['Can you finish by the due date?'],
        choices: [{ when: 'Yes', then: 'Press **Accept**.' }, { when: 'No', then: 'Press **Can’t make this date** before you accept. Write why and ask for a new date.' }, { when: 'You accepted, but now you need longer', then: 'Press **Need more time? Ask before it’s late**.' }],
        notes: [{ kind: 'approval', text: 'Every new date you ask for needs a yes. Nobody can approve their own request.' }],
      },
      { title: 'Start it', icon: 'rocket', link: TASKS, do: ['Set the status to **In progress**, so others know.'], screen: { title: 'Status', items: ['To do', '*In progress', 'Complete'] } },
      { title: 'Ask and update', icon: 'chat', link: TASKS, do: ['Write questions as a comment on the task, not in a private chat. Everyone on the task can then read them.', 'Add photos or files as proof.'] },
      { title: 'Finish', icon: 'check', link: TASKS, do: ['Set the status to **Complete**. The person who gave it is told.'], notes: [{ kind: 'stop', text: 'You can change the status of a task given to you, but not its title, date or people. Only the giver, the team head or the admin can.' }] },
    ],
  },
  {
    id: 'give-a-task', title: 'Create a task or give one', group: DAILY, icon: 'plus', for: ALL, page: '/team/tasks',
    summary: 'Ask anyone in the company for something, with a date.',
    keywords: 'task create assign priority due subtask repeat project follow',
    steps: [
      { title: 'Press New task', icon: 'plus', link: TASKS, do: ['Open **Tasks** and press **New task**.'], screen: { title: 'Tasks', items: ['My tasks', 'Assigned by me', '*New task'] } },
      { title: 'Say what you need', icon: 'edit', link: TASKS, do: ['Write a short title that says the result. Example: “Send 5 photos of the new roof box”.', 'Add details and files.'] },
      { title: 'Choose people', icon: 'users', link: TASKS, do: ['Pick one or more people from any team.'], notes: [{ kind: 'rule', text: 'Several people share one task: one status for all. If each must do their own, choose a copy each.' }, { kind: 'rule', text: 'A personal task is only for you. Nobody else can see it, not even the admin.' }] },
      { title: 'Set priority and date', icon: 'flag', link: TASKS, do: ['Pick the priority. It decides how far the date can be.'], choices: [{ when: 'Urgent', then: 'Must be done today.' }, { when: 'High', then: 'Today or tomorrow.' }, { when: 'Normal or Low', then: 'A later date.' }], notes: [{ kind: 'approval', text: 'A date too far ahead needs a yes from your team head, or from the admin if you are the head. The form tells you the latest date allowed.' }] },
      { title: 'Follow it', icon: 'eye', link: TASKS, do: ['Open **Assigned by me** to see how it is going.', 'Ask in a comment if it is quiet.'] },
    ],
  },
  {
    id: 'run-a-project', title: 'Run a project', group: DAILY, icon: 'flag', for: ALL, page: '/team/tasks',
    summary: 'For work with many tasks and people, like a shop event.',
    keywords: 'project owner deadline update summary milestone',
    steps: [
      { title: 'Create it', icon: 'plus', link: TASKS, do: ['Open **Tasks**, then **Projects**, and create a project. Anyone can.', 'Give it a name, an owner and a deadline.'] },
      { title: 'Add the tasks', icon: 'list', link: TASKS, do: ['Break the work into small tasks. Give each one a person and a date.'] },
      { title: 'Post updates', icon: 'megaphone', link: TASKS, do: ['Write a short update on the project: what is done, what is late, what is next.'] },
      { title: 'Close it', icon: 'check', link: TASKS, do: ['When every task is complete, mark the project complete.'], notes: [{ kind: 'rule', text: 'Only the project’s owner and the admin can change or close it.' }] },
    ],
  },
  {
    id: 'team-chat', title: 'Use Team chat', group: DAILY, icon: 'chat', for: ALL, page: '/team/chat',
    summary: 'Talk to one person, a team or a group.',
    keywords: 'message group mention call edit delete pin',
    steps: [
      { title: 'Pick the right place', icon: 'users', link: CHAT, do: ['One person: a direct message. Your team’s work: the team group.', 'Something to be done by a date: make a task instead.'] },
      { title: 'Write clearly', icon: 'edit', link: CHAT, do: ['Put the order number or customer in the message.', 'Type @ and a name to alert that person.'] },
      { title: 'Reply in the thread', icon: 'repeat', link: CHAT, do: ['Answer under the message, so the talk stays together.'] },
      { title: 'Made a mistake?', icon: 'return', link: CHAT, do: ['Edit your message.'], notes: [{ kind: 'time', text: 'You can edit for 30 minutes after sending.' }] },
    ],
  },
  {
    id: 'check-your-numbers', title: 'Check your delays and scorecard', group: DAILY, icon: 'chart', for: ALL, page: '/team/scorecard',
    summary: 'See what was late, and how your week went.',
    keywords: 'my delays weekly scorecard performance late report',
    steps: [
      { title: 'Open My delays', icon: 'warn', link: { href: '/team/delays', label: 'My delays' }, do: ['Open **My delays**. It lists the work that went late in your hands.'] },
      { title: 'Learn why', icon: 'search', link: { href: '/team/delays', label: 'My delays' }, do: ['Look for the same reason coming again. Example: always waiting for a supplier’s price.'] },
      { title: 'Open the Weekly scorecard', icon: 'chart', link: { href: '/team/scorecard', label: 'Weekly scorecard' }, do: ['See this week and the weeks before.', 'Press **How each number is counted** if a number looks strange.'] },
      { title: 'Talk about it', icon: 'chat', link: CHAT, do: ['If a number is wrong or a step is always slow, tell your team head.'] },
    ],
  },
  {
    id: 'claim-an-expense', title: 'Claim an expense or ask for a payment', group: DAILY, icon: 'receipt', for: ALL, page: '/team/payments',
    summary: 'You paid for the company, or something must be bought.',
    keywords: 'reimbursement bill money request approval payment petrol travel',
    steps: [
      { title: 'Keep the bill', icon: 'receipt', do: ['Take a clear photo of the bill, with the date and the amount.'] },
      { title: 'Press New expense', icon: 'plus', link: PAYMENTS, do: ['Open **Payments** and press **New expense**.', 'Choose the kind. For money you already paid yourself, choose **Reimbursement**.'] },
      { title: 'Fill and send', icon: 'send', link: PAYMENTS, do: ['Type the amount and what it was for, attach the bill, and send it.'] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['They approve it, put it on hold, or decline it with a reason.'] },
      { title: 'The admin pays', icon: 'wallet', by: 'Admin', do: ['The money is sent and the proof is attached.'] },
      { title: 'Follow it', icon: 'eye', link: PAYMENTS, do: ['Look under **In progress**, **Paid** or **Declined**.'], notes: [{ kind: 'rule', text: 'You can cancel it only while it is still waiting for approval.' }] },
    ],
  },
  {
    id: 'clock-in', title: 'Clock in and out', group: SELF, icon: 'clock', for: ALL, page: '/team',
    summary: 'Your attendance, in the RV Team phone app.',
    keywords: 'attendance punch face break late mark app rv team fix correction',
    steps: [
      { title: 'Set up your face once', icon: 'user', do: ['On your first day, open the RV Team app and set up your face photo.'] },
      { title: 'Clock in', icon: 'clock', do: ['Be at the office, turn on location, and clock in with your face.'], notes: [{ kind: 'rule', text: 'It works only at the office, unless you are field staff or your home day is approved.' }, { kind: 'time', text: 'There is a short grace time after your shift starts. After that you are late, and late marks can reduce your pay.' }] },
      { title: 'Take breaks', icon: 'pause', do: ['Start and end each break in the app.'] },
      { title: 'Clock out', icon: 'home', do: ['Clock out before you leave. If you forget, the day needs a check by HR.'] },
      { title: 'Something wrong?', icon: 'edit', do: ['In the app, ask to fix that day and write what happened. HR decides.'], notes: [{ kind: 'time', text: 'You can ask for the last 62 days. A month already closed for pay cannot change.' }] },
    ],
  },
  {
    id: 'apply-for-leave', title: 'Apply for leave', group: SELF, icon: 'calendar', for: ALL, page: '/team',
    summary: 'In the RV Team phone app: ask, wait for the yes, then go.',
    keywords: 'leave holiday sick casual balance medical certificate app',
    steps: [
      { title: 'Check your balance', icon: 'search', do: ['Open leave in the RV Team app and see how many days you have.'] },
      { title: 'Send the request', icon: 'send', do: ['Choose the kind of leave and the days, and write the reason.', 'Sick for several days? Add the medical certificate.'], notes: [{ kind: 'approval', text: 'If someone in your team is already away on that day, it skips your head and goes to the admin.' }] },
      { title: 'Your head decides', icon: 'decide', by: 'Team head', do: ['They approve or reject it, with a reason.'], notes: [{ kind: 'rule', text: 'If you are the head yourself, it goes straight to HR.' }] },
      { title: 'HR decides', icon: 'approve', by: 'HR', do: ['After HR approves, the days leave your balance.'] },
      { title: 'Hand over your work', icon: 'handshake', link: TASKS, do: ['Before you go, tell your team what is open and who covers it.'], notes: [{ kind: 'stop', text: 'Do not book travel before HR has approved.' }] },
    ],
  },
  {
    id: 'work-away-from-office', title: 'Work from home or on duty outside', group: SELF, icon: 'map', for: ALL, page: '/team',
    summary: 'Two different requests in the RV Team phone app.',
    keywords: 'wfh work from home on-duty field visit outside app',
    steps: [
      { title: 'Pick the right one', icon: 'decide', do: ['Think about where you will work.'], choices: [{ when: 'At home', then: 'Ask for work from home.' }, { when: 'At a customer, supplier or event', then: 'Ask for on-duty.' }] },
      { title: 'Send it early', icon: 'send', do: ['In the RV Team app choose the days and write the reason.'], notes: [{ kind: 'time', text: 'Work from home can never be asked for a past day. On-duty can be sent up to 7 days late.' }] },
      { title: 'Wait for the yes', icon: 'approve', by: 'HR or team head', do: ['Work from home: only HR approves.', 'On-duty: your team head first, then HR.'] },
      { title: 'Work that day', icon: 'clock', do: ['Working from home: clock in and out as usual. The app lets you do it from home only after HR approved.', 'On-duty: the day counts as present, without clocking in.'], notes: [{ kind: 'rule', text: 'Neither one uses your leave days.' }] },
    ],
  },
  {
    id: 'see-your-payslip', title: 'See your payslip', group: SELF, icon: 'money', for: ALL, page: '/team',
    summary: 'In the RV Team phone app, after payroll is approved.',
    keywords: 'salary pay slip month deduction app',
    steps: [
      { title: 'HR prepares the month', icon: 'calculator', by: 'HR', do: ['They count your days and leave.'] },
      { title: 'The admin approves', icon: 'approve', by: 'Admin', do: ['After that, your payslip appears in the app.'] },
      { title: 'Read it', icon: 'eye', do: ['Open payslips in the RV Team app and choose the month.'], notes: [{ kind: 'rule', text: 'Your salary is private. Your team head cannot see it.' }] },
      { title: 'Something wrong?', icon: 'chat', link: CHAT, do: ['Send HR a direct message with the month and the line. Do not write it in a group.'] },
    ],
  },
  {
    id: 'company-calendar', title: 'See holidays and company events', group: SELF, icon: 'calendar', for: ALL, page: '/team/company-calendar',
    summary: 'One calendar for the whole company.',
    keywords: 'holiday event meeting who is away',
    steps: [
      { title: 'Open the calendar', icon: 'calendar', link: { href: '/team/company-calendar', label: 'Company calendar' }, do: ['Press the calendar icon at the top of the panel.'] },
      { title: 'Look at a day', icon: 'eye', link: { href: '/team/company-calendar', label: 'Company calendar' }, do: ['You see holidays, meetings, events, and who is on leave or working from home.'] },
      { title: 'Need something added?', icon: 'plus', link: { href: '/team/company-calendar', label: 'Company calendar' }, do: ['Ask your team head for a team meeting or event.', 'Ask HR for a holiday or an HR event.'], notes: [{ kind: 'stop', text: 'Members can look but cannot add.' }] },
    ],
  },
  {
    id: 'report-a-problem', title: 'Report a problem', group: LEARN, icon: 'bug', for: ALL, page: '/team/problems',
    summary: 'Something is broken or blocks your work.',
    keywords: 'issue help stuck solved fix error',
    steps: [
      { title: 'Search first', icon: 'search', link: PROBLEMS, do: ['Open **Problems**, press **Solved by the team** and search. Someone may have solved it already.'] },
      { title: 'Report it', icon: 'plus', link: PROBLEMS, do: ['Press **Report a problem**.', 'Write what is happening and what you tried. Add a photo of the screen.'] },
      { title: 'Watch for answers', icon: 'chat', link: PROBLEMS, do: ['Your report is under **My problems**.'] },
      { title: 'Write how it was solved', icon: 'check', link: PROBLEMS, do: ['When it works again, write the fix. The next person will find it.'], notes: [{ kind: 'rule', text: 'Solved problems can be read by all staff, so never put a customer’s private details in one.' }] },
    ],
  },
  {
    id: 'finish-your-training', title: 'Do your lessons and training', group: LEARN, icon: 'book', for: ALL, page: '/team/training',
    summary: 'Learn your job, take the test, and get signed off.',
    keywords: 'lesson course test exam buddy onboarding new joiner learn',
    steps: [
      { title: 'Open Training', icon: 'book', link: TRAINING, do: ['Open **Training**. Under **My training** you see what was given to you, and your buddy.'] },
      { title: 'Read each lesson', icon: 'eye', link: LESSONS, do: ['Open the lessons in order and mark each one finished.'] },
      { title: 'Take the test', icon: 'edit', link: TRAINING, do: ['Press **Start the test**.'], notes: [{ kind: 'rule', text: 'You need 80% to pass, and you have 3 tries.' }] },
      { title: 'Your head signs you off', icon: 'approve', by: 'Team head', do: ['They mark the written answers and sign off the training.'] },
    ],
  },
  {
    id: 'ask-sprocket', title: 'Ask Sprocket, the AI helper', group: LEARN, icon: 'rocket', for: ALL, page: '/team/sprocket',
    summary: 'Quick answers about products, orders and our rules.',
    keywords: 'ai assistant bot question answer',
    steps: [
      { title: 'Ask', icon: 'chat', link: { href: '/team/sprocket', label: 'Sprocket' }, do: ['Open **Sprocket** and type your question, or press a ready one like **My day**.'] },
      { title: 'Check important answers', icon: 'shield', link: { href: '/team/sprocket', label: 'Sprocket' }, do: ['For money, dates and stock, open the real page and check before you tell a customer.'] },
      { title: 'Say if it helped', icon: 'star', link: { href: '/team/sprocket', label: 'Sprocket' }, do: ['Press the thumbs up or the thumbs down under the answer. It makes the answers better.'] },
    ],
  },

  {
    id: 'approve-for-your-team', title: 'Approve leave and task dates', group: HEAD_GROUP, icon: 'approve', for: HEADS, page: '/team/approvals',
    summary: 'Your people wait for your answer.',
    keywords: 'approval head leave task date on-duty reject',
    steps: [
      { title: 'Open Approvals', icon: 'approve', link: APPROVALS, do: ['Open **Approvals**. Everything that waits for you is there.'], notes: [{ kind: 'time', text: 'Leave should be answered within 1 office day.' }] },
      { title: 'Check before you say yes', icon: 'eye', link: APPROVALS, do: ['Leave: who covers the work on those days?', 'Task date: is the reason real?'] },
      { title: 'Decide', icon: 'decide', link: APPROVALS, do: ['Approve or reject. Rejecting needs a reason, and the person sees it.'], notes: [{ kind: 'rule', text: 'After you, leave goes to HR for the last yes.' }, { kind: 'stop', text: 'You cannot decide your own requests.' }] },
      { title: 'On-duty is in the phone app', icon: 'phone', do: ['Open the RV Team app and look in its approvals.', 'Do it daily. On-duty requests do not show on this website.'], notes: [{ kind: 'rule', text: 'Work from home does not come to you. HR decides it alone.' }] },
    ],
  },
  {
    id: 'run-your-team', title: 'Keep your team on time', group: HEAD_GROUP, icon: 'users', for: HEADS, page: '/team/members',
    summary: 'A short daily check of people, tasks and late work.',
    keywords: 'head manage overview delays members daily review',
    steps: [
      { title: 'Look at late work', icon: 'flame', link: SOUP, do: ['Open **Hot soup** and look at your team’s hot items and who holds them.'], notes: [{ kind: 'rule', text: 'Work with no owner lands on you first.' }] },
      { title: 'Look at tasks', icon: 'list', link: TASKS, do: ['See what each person has, and what is late.', 'You can edit, move or re-date any task of your team.'] },
      { title: 'Look at people', icon: 'users', link: MEMBERS, do: ['Open **My team** to see your members.'] },
      { title: 'Talk to one person', icon: 'chat', link: { href: '/team/delays', label: 'My delays' }, do: ['Open **My delays** and press **My team**. Ask what blocks them, and remove it.'] },
    ],
  },
  {
    id: 'train-a-new-person', title: 'Train a new team member', group: HEAD_GROUP, icon: 'book', for: HEADS, page: '/team/training',
    summary: 'From writing lessons to signing off.',
    keywords: 'onboarding lessons test buddy sign off new joiner',
    steps: [
      { title: 'Post the lessons', icon: 'upload', link: LESSONS, do: ['Open **Lessons** and press **Post a lesson**. One lesson for one job.'] },
      { title: 'Build the training', icon: 'list', link: TRAINING, do: ['Open **Training** and press **Set up training**.', 'Put the lessons in order and add test questions.'] },
      { title: 'Give it to the person', icon: 'user', link: TRAINING, do: ['Press **Assign to someone** and choose a buddy who helps them.'] },
      { title: 'Mark the test', icon: 'edit', link: TRAINING, do: ['Mark the written answers. The pass mark is 80%.', 'After 3 failed tries you can allow one more.'] },
      { title: 'Sign off', icon: 'check', link: TRAINING, do: ['When you have seen them do the job well, press **Sign off**.'] },
    ],
  },
  {
    id: 'hand-over-work', title: 'Hand over work when someone leaves', group: HEAD_GROUP, icon: 'handshake', for: HEADS, page: '/team/handover',
    summary: 'Nothing they held should be lost.',
    keywords: 'resignation exit leaving last day transfer',
    steps: [
      { title: 'HR starts it', icon: 'file', by: 'HR or admin', do: ['They record the resignation and the last working day.'] },
      { title: 'Open the handover', icon: 'handshake', link: HANDOVER, do: ['Open **Handover** and press the person. You see their open tasks, leads and orders.'] },
      { title: 'Plan the cover', icon: 'users', link: HANDOVER, do: ['Decide who should take over, and tell HR or the admin.', 'The person leaving writes the handover note. Ask them to do it early.'], notes: [{ kind: 'stop', text: 'You can only read this page. You cannot change it.' }] },
      { title: 'The work moves', icon: 'move', by: 'HR or admin', do: ['They name the replacement and press **Start handover**. Tasks, leads and quotations move together.', 'Then check on the page that nothing is left.'] },
      { title: 'Access is removed', icon: 'lock', by: 'Admin', do: ['On the last day, their panel access is removed.', 'You can still read their history under **Past members**.'] },
    ],
  },
];
