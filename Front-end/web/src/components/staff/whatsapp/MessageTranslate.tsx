'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Languages, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { canTranslate, type ChatDetail, type ChatMessage, type TranslateResult } from './chatTypes';

/**
 * "Translate" under one chat message: the English appears under the original. The
 * server keeps it on the message, so it shows for everyone afterwards and the same
 * message is never translated (or paid for) twice.
 */
export default function MessageTranslate({ phone, m }: { phone: string; m: ChatMessage }) {
  const queryClient = useQueryClient();
  const [english, setEnglish] = useState(false);
  const [error, setError] = useState('');
  const run = useMutation({
    mutationFn: () => apiClient.post<TranslateResult>(
      `/staff/whatsapp-chats/${encodeURIComponent(phone)}/messages/${encodeURIComponent(m.id)}/translate`, {},
    ),
    onSuccess: (res) => {
      setError('');
      if ('alreadyEnglish' in res) { setEnglish(true); return; }
      // Put it on the cached chat straight away; the next refresh brings the same.
      queryClient.setQueryData<{ chat: ChatDetail }>(staffKeys.whatsappChat(phone), (old) => (old
        ? { chat: { ...old.chat, messages: old.chat.messages.map((x) => (x.id === m.id ? { ...x, translation: res.translation } : x)) } }
        : old));
    },
    onError: (e: unknown) => setError(errorMessage(e, 'Could not translate. Please try again.')),
  });

  if (m.translation) {
    return (
      <div className="mt-2 border-t border-black/10 pt-1.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
          English{m.translation.language ? ` (from ${m.translation.language})` : ''}
        </p>
        <p className="whitespace-pre-wrap break-words text-gray-800">{m.translation.text}</p>
      </div>
    );
  }
  if (!canTranslate(m)) return null;
  if (english) return <p className="mt-1 text-xs text-gray-500">Already in English.</p>;
  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => run.mutate()}
        disabled={run.isPending}
        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline disabled:opacity-60"
      >
        {run.isPending ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Languages className="h-3 w-3" aria-hidden />}
        {run.isPending ? 'Translating…' : 'Translate'}
      </button>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
