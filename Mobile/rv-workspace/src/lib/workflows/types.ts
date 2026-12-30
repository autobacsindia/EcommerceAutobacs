// COPY of Front-end/web/src/lib/workflows/types.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/**
 * The staff "Workflows" guides, as data: a job → its steps → what to press, where, and
 * the rule that applies. One renderer (components/workflows) draws every guide, so a new
 * workflow is one new entry in its team's file and nothing else.
 *
 * Writing rules
 *   - Take the rule from the code (Back-end/server), not from an old document.
 *   - **Bold** is only for words a person sees on the screen (a button, tab or field).
 *     workflows.test.ts looks each one up in the panel's source, so a renamed button
 *     fails the test instead of leaving a guide that lies.
 *   - A link must be a page that role has in its menu; the same test checks it.
 *   - Numbers an admin can edit (daily targets, points) are read live: use `live`.
 *   - Never put customer, salary or other private data here. The repository is public.
 */

/** Who is looking. Built on the server from the signed-in account, never from the browser. */
export type Viewer = { role: 'admin' } | { role: 'staff'; team: string; isHead: boolean; canSell: boolean };

/** Whose job a workflow is; team '*' is every team (never the admin). `only` narrows a team to its head, or (GTM) to those who sell. */
export type Audience = { team: string; only?: 'head' | 'seller' };

export type WorkflowIcon =
  | 'approve' | 'bank' | 'bell' | 'book' | 'box' | 'bug' | 'calculator' | 'calendar' | 'car' | 'cart' | 'chart' | 'chat' | 'check' | 'clock'
  | 'coins' | 'coupon' | 'decide' | 'edit' | 'eye' | 'factory' | 'file' | 'flame' | 'flag' | 'gift' | 'globe' | 'hand' | 'handshake' | 'home' | 'image'
  | 'inbox' | 'lock' | 'list' | 'mail' | 'map' | 'megaphone' | 'money' | 'move' | 'pause' | 'phone' | 'plus' | 'qr' | 'receipt' | 'refund' | 'repeat' | 'return'
  | 'rocket' | 'search' | 'send' | 'settings' | 'shield' | 'star' | 'switch' | 'tag' | 'target' | 'trophy' | 'truck' | 'upload' | 'user' | 'users' | 'video' | 'wallet' | 'warn';

export type NoteKind =
  /** How the system behaves. */
  | 'rule'
  /** Someone must say yes. */
  | 'approval'
  /** A time limit. */
  | 'time'
  /** What this role cannot do. */
  | 'stop'
  /** Helpful, not enforced. */
  | 'tip';

export type Note = { kind: NoteKind; text: string };

export type Step = {
  /** Short order: "Take the lead". */
  title: string;
  icon: WorkflowIcon;
  /** What to do, in order. */
  do: string[];
  /** The page where it is done. */
  link?: { href: string; label: string };
  notes?: Note[];
  /** Set when somebody else does this step: "Accounts", "The customer". */
  by?: string;
  /** Where the road splits: what you see → what to do. */
  choices?: { when: string; then: string }[];
  /** A small drawing of the screen: its title and what is on it. A leading * marks what to press. */
  screen?: { title: string; items: string[] };
  /** Numbers the admin can change, read from the server when the step is opened. */
  live?: 'targets' | 'points';
};

export type Workflow = {
  /** In the address: /team/workflows/<id>. Never reuse or rename one: people save the link. */
  id: string;
  title: string;
  /** One line: from what, to what. */
  summary: string;
  /** Heading on the list page. */
  group: string;
  icon: WorkflowIcon;
  for: Audience[];
  /** The page this job lives on. If its feature is switched off, the guide leaves the list. */
  page: string;
  /** Other words people search for. */
  keywords?: string;
  steps: Step[];
};
