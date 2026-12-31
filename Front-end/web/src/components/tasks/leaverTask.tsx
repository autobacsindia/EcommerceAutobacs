'use client';

/**
 * A task whose people have all left (`task.orphaned`): say so, and give whoever it
 * waits on (`can`, decided by the server) the ways forward — finish it, take it
 * over, or give it to someone. Before, the page kept saying it waited for them.
 */
import { useState } from 'react';
import { CheckCircle2, UserMinus, UserPlus } from 'lucide-react';
import AssigneePicker from './AssigneePicker';
import { MAX_ASSIGNEES, type Assignee, type Task } from './types';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50';

export function LeaverPanel({ task, choices, saving, onDone, onGive }: {
  task: Task; choices: Assignee[]; saving: boolean; onDone: () => void; onGive: (ids: string[]) => void;
}) {
  const [draft, setDraft] = useState<string[]>([]);
  if (!task.orphaned || task.bucket !== 'open') return null;
  const names = task.assignees.map((p) => p.name).join(' and ');
  // The admin oversees; the work goes to someone in a team.
  const me = choices.find((p) => p.me && p.team);
  const mayAct = task.can.status || task.can.reassign;
  return (
    <div role="status" className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p className="flex items-start gap-2">
        <UserMinus aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <strong>{names || 'Whoever had this'} {task.assignees.length > 1 ? 'have' : 'has'} left.</strong>{' '}
          {mayAct ? 'If the work is finished, mark it done. If not, take it over or give it to someone.' : `It waits for the ${task.teamLabel} team or the admin.`}
        </span>
      </p>
      {mayAct && (
        <div className="flex flex-wrap items-center gap-2">
          {task.can.status && (
            <button type="button" disabled={saving} onClick={onDone} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
              <CheckCircle2 aria-hidden className="h-4 w-4" /> Mark as done
            </button>
          )}
          {task.can.reassign && me && (
            <button type="button" disabled={saving} onClick={() => onGive([me.id])} className={`${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>
              I’ll take it over
            </button>
          )}
          {task.can.reassign && choices.length > 0 && (
            <AssigneePicker
              people={choices}
              selected={draft}
              onChange={setDraft}
              onDone={() => { if (draft.length) onGive(draft); setDraft([]); }}
              max={MAX_ASSIGNEES}
              label="People"
              triggerLabel="Give it to someone"
              disabled={saving}
              trigger={<span className={`${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}><UserPlus aria-hidden className="h-4 w-4" /> Give it to someone</span>}
            />
          )}
        </div>
      )}
    </div>
  );
}
