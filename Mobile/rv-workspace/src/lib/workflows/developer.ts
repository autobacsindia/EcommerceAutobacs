// COPY of Front-end/web/src/lib/workflows/developer.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** Developer's guides. Checked on 2026-12-27 against clientErrorService and routes/features.js. */
import type { Workflow } from './types';

const ERR = { href: '/team/site-errors', label: 'Website errors' };
const FEAT = { href: '/team/features', label: 'Feature switches' };

export const DEVELOPER_WORKFLOWS: Workflow[] = [
  {
    id: 'fix-website-error', title: 'Fix a website error', group: 'Website', icon: 'bug', for: [{ team: 'developer' }], page: '/team/site-errors',
    summary: 'From the error a customer met to a release that fixes it.',
    keywords: 'bug error resolve reopen crash site errors pr',
    steps: [
      { title: 'Open Website errors', icon: 'inbox', link: ERR, do: ['Open **Website errors** and stay on **Open**.', 'Checkout and payment errors come first, then the ones with the most customers.'] },
      { title: 'Read the examples', icon: 'eye', link: ERR, do: ['Open one and read the message, the page and **Latest examples**.'], notes: [{ kind: 'rule', text: 'Errors met by staff and admins are not collected. An error disappears 30 days after it was last seen.' }] },
      { title: 'Repeat it, then fix it', icon: 'edit', do: ['Make the error happen on your computer. Write a test that fails, then fix it.'] },
      { title: 'Release it', icon: 'rocket', do: ['Open a pull request to develop. It goes live with the next release.'], notes: [{ kind: 'stop', text: 'Never push to main. That goes straight to the live shop.' }] },
      { title: 'Mark it resolved', icon: 'check', link: ERR, do: ['When it is live, write what fixed it (the PR number) and press **Mark resolved**.'], notes: [{ kind: 'tip', text: 'It came back? Press **Reopen**.' }] },
    ],
  },
  {
    id: 'solve-staff-problem', title: 'Help with a staff problem', group: 'Website', icon: 'handshake', for: [{ team: 'developer' }], page: '/team/problems',
    summary: 'Other teams write here when a tool is broken.',
    keywords: 'problem ticket support team panel broken',
    steps: [
      { title: 'Look for new ones', icon: 'inbox', link: { href: '/team/problems', label: 'Problems' }, do: ['Open **Problems** and read those about the panel, the website or the apps.'], notes: [{ kind: 'time', text: 'An open problem turns hot after 2 office days.' }] },
      { title: 'Ask and try', icon: 'chat', link: { href: '/team/problems', label: 'Problems' }, do: ['Ask for the page, the time and a photo. Try the same steps.'] },
      { title: 'Fix it or explain it', icon: 'edit', link: { href: '/team/tasks', label: 'Tasks' }, do: ['A real bug? Make a task for it. A misunderstanding? Explain it in simple words.'] },
      { title: 'Write how it was solved', icon: 'check', link: { href: '/team/problems', label: 'Problems' }, do: ['Write the answer, so the next person finds it.'] },
    ],
  },
  {
    id: 'switch-a-feature', title: 'Turn a feature on or off', group: 'Website', icon: 'switch', for: [{ team: 'developer', only: 'head' }], page: '/team/features',
    summary: 'Works in seconds, without a release.',
    keywords: 'feature flag switch disable emergency toggle',
    steps: [
      { title: 'Know who uses it', icon: 'users', link: FEAT, do: ['Ask the team that works with it. Tell them before you switch.'], notes: [{ kind: 'stop', text: 'Only the Developer head can switch. Members and the admin cannot.' }] },
      { title: 'Open Feature switches', icon: 'switch', link: FEAT, do: ['Open **Feature switches** and pick the app: website, staff panel or a phone app.'] },
      { title: 'Press the switch', icon: 'hand', link: FEAT, do: ['It works within a minute. A risky one asks you to type its name first.'], notes: [{ kind: 'rule', text: 'Every change is recorded with your name. Login, cart, checkout and payments can never be switched off here.' }] },
      { title: 'Check it', icon: 'check', link: FEAT, do: ['Open the app and see that it is really on or off. Then tell the team.'] },
    ],
  },
];
