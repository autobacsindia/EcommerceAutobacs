/**
 * What a seller or the GTM head reads after acting on a lead. Keyed by the server's
 * `outcome`, so a lost race ("changed", "taken", "closed") or a repeat gives no message:
 * the card already explains those.
 */
import type { ActionMessageInput } from '@/components/ui/ActionMessage';
import { formatDateTimeIST } from '@/lib/datetime';
import { followUpOption } from './followUpStatus';

type Lead = {
  id: string;
  name?: string | null;
  followingUp?: { name: string } | null;
  nextFollowUp?: { at: string } | null;
  followUpStatus?: { status: string } | null;
};

export function leadMessage(res: { success?: boolean; outcome: string; warning?: string; lead: Lead }): ActionMessageInput | null {
  if (res.success === false || !res.lead) return null;
  const { lead } = res;
  const who = lead.name?.trim() || 'this lead';
  const by = lead.nextFollowUp?.at ? `follow up by ${formatDateTimeIST(lead.nextFollowUp.at)}.` : undefined;
  const say = (title: string, detail?: string, next?: string): ActionMessageInput => ({ id: `lead:${lead.id}`, title: title.replace(/^this/, 'This'), detail, next });
  switch (res.outcome) {
    case 'claimed': return say(`You are now following up ${who}`, 'Others can see that the lead is yours.', 'contact the customer and record how it went.');
    case 'released': return say(`${who} is free again`, 'Nobody is following up this lead now.', 'any seller can take it.');
    case 'reassigned': return say(`${who} moved to ${lead.followingUp?.name || 'the new person'}`, 'It is in their leads now, not with the person before.', by);
    case 'saved': {
      const status = followUpOption(lead.followUpStatus?.status)?.label;
      return say(`Follow-up saved for ${who}`, status ? `Result: ${status}.` : undefined, by);
    }
    case 'rescheduled': return say(`Follow-up moved for ${who}`, undefined, by);
    case 'resolved': return say(`${who} resolved`, 'It has left the open leads.', 'you can open it again from Resolved.');
    case 'reopened': return say(`${who} is open again`, 'It is back in the open leads.', by);
    default: return null;
  }
}

export const leadEditedMessage = (id: string, name: string, fields: string[]): ActionMessageInput => ({
  id: `lead:${id}`, title: `Details saved for ${name || 'this lead'}`, detail: fields.length ? `Changed: ${fields.join(', ')}.` : undefined,
});
