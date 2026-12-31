/**
 * Who may do what to a person in a group's member list. The server decides
 * (chatService); this only keeps buttons it would refuse off the screen.
 */
import type { JoinRule, Person } from '../api/types';

export type PersonAction = 'admin-on' | 'admin-off' | 'mod-on' | 'mod-off' | 'handover' | 'remove';

export function personActions(p: Pick<Person, 'id' | 'groupAdmin' | 'moderator'>, o: { meId: string; run: boolean; manage: boolean; iRunIt: boolean; automatic: boolean }): PersonAction[] {
  if (!o.run) return o.manage && p.id !== o.meId && !p.groupAdmin && !p.moderator ? ['remove'] : [];
  const list: PersonAction[] = [p.groupAdmin ? 'admin-off' : 'admin-on'];
  // Only the admin changes who is in a built-in chat, so it has no moderators.
  if (!p.groupAdmin && !o.automatic) list.push(p.moderator ? 'mod-off' : 'mod-on');
  // A built-in chat belongs to the company, so nobody hands it over.
  if (o.iRunIt && !o.automatic && p.id !== o.meId) list.push('handover');
  if (!p.groupAdmin) list.push('remove');
  return list;
}

export const JOIN_RULES: { value: JoinRule; label: string }[] = [
  { value: 'invite', label: 'Only added' },
  { value: 'ask', label: 'Can ask' },
  { value: 'open', label: 'Anyone' },
];

export const joinRuleText = (rule: JoinRule): string =>
  rule === 'open'
    ? 'Everyone sees it in Company groups and can join by themselves.'
    : rule === 'ask'
      ? 'Everyone sees its name in Company groups. Someone here lets each person in.'
      : 'Private. Nobody else can see that this group exists.';
