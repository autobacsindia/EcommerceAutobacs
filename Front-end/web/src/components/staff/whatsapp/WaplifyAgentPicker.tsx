'use client';

import { useCallback, useEffect, useState } from 'react';
import apiClient from '@/lib/api-client';

/*
 * The "Waplify agent" column of the GTM team screen (admin / GTM head). Linking each
 * salesperson to their Waplify inbox agent is what keeps a WhatsApp chat's owner the
 * same in the panel and in Waplify — most GTM staff sign in with company logins whose
 * e-mail cannot match Waplify's. Backend: services/rexa/chatOwnerService.js.
 */

export type AgentOption = { agentId: string; name: string; email: string; linkedTo: string | null };
export type AgentPerson = {
  userId: string; name: string; agentId: string | null; agentName: string;
  how: 'linked' | 'auto' | 'missing' | null;
};
export type AgentLinks = { configured: boolean; agents: AgentOption[]; people: AgentPerson[] };

const errorText = (e: unknown) => (e instanceof Error && e.message) || 'Could not save. Try again.';

/** Loads the links once (when enabled) and saves one change at a time. */
export function useWaplifyAgentLinks(enabled: boolean) {
  const [links, setLinks] = useState<AgentLinks | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLinks(await apiClient.get<AgentLinks>('/staff/whatsapp-chats/waplify-agents'));
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => { if (enabled) load(); }, [enabled, load]);

  const save = useCallback(async (userId: string, agentId: string | null) => {
    setSaving(userId);
    setError('');
    try {
      setLinks(await apiClient.put<AgentLinks>(`/staff/whatsapp-chats/waplify-agents/${userId}`, { agentId }));
    } catch (e) {
      setError(errorText(e));
      await load();
    } finally {
      setSaving(null);
    }
  }, [load]);

  return { links, error, saving, save };
}

/** Label for an agent in the dropdown: who already has it. */
export function agentLabel(a: AgentOption, forName: string): string {
  return a.linkedTo && a.linkedTo !== forName ? `${a.name} (linked to ${a.linkedTo})` : a.name;
}

export function WaplifyAgentCell({
  userId, links, saving, onSave,
}: {
  userId: string;
  links: AgentLinks | null;
  saving: boolean;
  onSave: (userId: string, agentId: string | null) => void;
}) {
  if (!links) return <span className="text-gray-400">…</span>;
  if (!links.configured) return <span className="text-gray-400">Waplify not set up</span>;
  const person = links.people.find((p) => p.userId === userId);
  if (!person) return <span className="text-gray-400">—</span>;
  return (
    <div className="space-y-0.5">
      <select
        aria-label={`Waplify agent for ${person.name}`}
        className="max-w-[14rem] rounded border border-gray-300 px-2 py-1 text-xs"
        value={person.how === 'linked' ? person.agentId ?? '' : ''}
        disabled={saving}
        onChange={(e) => onSave(userId, e.target.value || null)}
      >
        <option value="">Not linked</option>
        {links.agents.map((a) => (
          <option key={a.agentId} value={a.agentId} disabled={!!a.linkedTo && a.linkedTo !== person.name}>
            {agentLabel(a, person.name)}
          </option>
        ))}
      </select>
      {person.how === 'auto' && (
        <p className="text-[11px] text-gray-500">Matched to {person.agentName} by e-mail/name. Pick it to make it sure.</p>
      )}
      {person.how === 'missing' && (
        <p className="text-[11px] text-red-600">Linked agent no longer in Waplify. Pick again.</p>
      )}
      {!person.how && <p className="text-[11px] text-amber-700">Not linked: their WhatsApp chats will not follow Waplify.</p>}
    </div>
  );
}
