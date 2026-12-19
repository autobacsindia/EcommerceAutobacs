'use client';

import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Languages, Loader2, RefreshCw, Send, Smile, Undo2, X } from 'lucide-react';
import EmojiPicker from '@/components/chat/EmojiPicker';
import { postForm } from '@/lib/postForm';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import {
  fillTemplate, insertEmoji, newSendKey, preparePhoto, defaultReplyLanguage, REPLY_LANGUAGES, type ChatDetail, type TemplateList,
} from './chatTypes';

type SendBody = { text: string } | { template: string; params: string[] } | { photo: Blob; caption: string };
interface SendResult { outcome: 'sent' | 'shadow' | 'duplicate' | 'failed'; chat: ChatDetail | null }

const OUTCOME_NOTE: Record<string, string> = {
  shadow: 'Saved as a draft. WhatsApp is in practice mode, so nothing was sent.',
  duplicate: 'Already sent.',
};

/**
 * Reply to the customer from the panel. Free text inside 24 hours of the customer's
 * last message; after that WhatsApp allows only an approved template, so the box turns
 * into a template picker. One send key per message: a double-click or a retried
 * request sends once (the server keeps the key). The key changes only after the
 * server has answered — a network error keeps it, so trying again cannot double-send.
 */
export default function ReplyBox({ phone, chat }: { phone: string; chat: ChatDetail }) {
  const queryClient = useQueryClient();
  const key = useRef(newSendKey());
  const [text, setText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // Where the caret was when the box lost focus to the emoji button.
  const caret = useRef<{ start: number; end: number } | null>(null);
  const [template, setTemplate] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  // Translate to the customer's language: fills the box, never sends.
  const [lang, setLang] = useState(() => defaultReplyLanguage(chat.customerLanguage));
  const [original, setOriginal] = useState<string | null>(null);
  // A photo to send (pasted, attached or dropped), with its preview. The text box
  // becomes its caption.
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const reply = chat.reply;
  const freeText = !!reply?.windowOpen;

  const takePhoto = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const blob = await preparePhoto(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This picture could not be read.');
    }
  };
  // Paste a screenshot or copied photo straight into the box, like WhatsApp.
  const onPaste = (e: ClipboardEvent) => {
    const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    void takePhoto(item.getAsFile());
  };

  const templates = useQuery({
    queryKey: staffKeys.whatsappTemplates(),
    queryFn: () => apiClient.get<TemplateList>('/staff/whatsapp-chats/templates'),
    enabled: !!reply?.allowed && !reply.optedOut && !freeText,
    staleTime: 5 * 60_000,
  });
  const picked = templates.data?.templates.find((t) => t.name === template) ?? null;

  // "Refresh list": Waplify pulls the templates from Meta, then we read them again.
  // For a template that was approved minutes ago and is not in the list yet.
  const refresh = useMutation({
    mutationFn: () => apiClient.get<TemplateList>('/staff/whatsapp-chats/templates?fresh=1'),
    onSuccess: (res) => queryClient.setQueryData(staffKeys.whatsappTemplates(), res),
  });

  const send = useMutation({
    mutationFn: (body: SendBody) => {
      if ('photo' in body) {
        const form = new FormData();
        form.append('clientKey', key.current);
        if (body.caption.trim()) form.append('caption', body.caption);
        form.append('photo', body.photo, body.photo.type === 'image/png' ? 'photo.png' : 'photo.jpg');
        return postForm<SendResult>(`/staff/whatsapp-chats/${encodeURIComponent(phone)}/reply-photo`, form);
      }
      return apiClient.post<SendResult>(
        `/staff/whatsapp-chats/${encodeURIComponent(phone)}/reply`,
        { ...body, clientKey: key.current },
      );
    },
    onSuccess: (res) => {
      key.current = newSendKey();
      setError('');
      setNote(OUTCOME_NOTE[res.outcome] ?? '');
      setText('');
      setOriginal(null);
      setTemplate('');
      setParams([]);
      setPhoto(null);
      // A sent reply may come back without the chat (it could not be re-read): fetch it.
      if (res.chat) queryClient.setQueryData(staffKeys.whatsappChat(phone), { chat: res.chat });
      else queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChat(phone) });
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChats() });
      queryClient.invalidateQueries({ queryKey: staffKeys.salesActivity() });
    },
    onError: (e: unknown) => {
      // The server answered (refused or WhatsApp failed): this key is used up.
      if ((e as { status?: number })?.status) key.current = newSendKey();
      // WhatsApp was slow: the message may still go out, and the chat shows it as
      // "Sending…" while we check. Clear the box so one more click cannot send it twice.
      const raw = (e as { rawData?: { checking?: boolean; message?: string } })?.rawData;
      if (raw?.checking) {
        setError('');
        setNote(raw.message || 'WhatsApp was slow to answer. Checking whether it went out.');
        setText('');
        setOriginal(null);
        setPhoto(null);
        queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChat(phone) });
        return;
      }
      setNote('');
      setError(errorMessage(e, 'Could not send. Check your connection and try again.'));
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChat(phone) });
    },
  });

  const translate = useMutation({
    mutationFn: (body: { text: string; language: string }) => apiClient.post<{ text: string; language: string }>(
      `/staff/whatsapp-chats/${encodeURIComponent(phone)}/translate-reply`, body,
    ),
    onSuccess: (res, body) => {
      setError('');
      setOriginal(body.text);
      setText(res.text);
      setNote(`Translated to ${res.language}. Check it, then press Send.`);
    },
    onError: (e: unknown) => {
      setNote('');
      setError(errorMessage(e, 'Could not translate. Your text is unchanged.'));
    },
  });
  const langName = REPLY_LANGUAGES.find((l) => l.code === lang)?.name ?? '';

  if (!reply) return null;
  if (reply.optedOut) {
    return <p className="border-t border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">This customer replied STOP, so WhatsApp messages to them are off. They can turn them back on by sending START.</p>;
  }
  if (!reply.allowed) {
    return <p className="border-t border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">This chat is {chat.owner?.name || 'someone else'}&apos;s. Only they, the GTM head or the admin can reply. Ask the GTM head to move it to you.</p>;
  }

  const canSendTemplate = !!picked && params.length === picked.variables && params.every((p) => p.trim());
  const submit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (send.isPending) return;
    if (freeText) {
      if (photo) send.mutate({ photo: photo.blob, caption: text });
      else if (text.trim()) send.mutate({ text });
    } else if (picked && canSendTemplate) {
      send.mutate({ template: picked.name, params });
    }
  };

  /** Put the emoji where the caret was (replacing a selection), never past the length limit. */
  const addEmoji = (emoji: string) => {
    const at = caret.current ?? { start: text.length, end: text.length };
    const next = insertEmoji(text, at.start, at.end, emoji);
    if (next.text.length > (photo ? 1024 : 4096)) return;
    setText(next.text);
    if (original !== null) setOriginal(null);
    caret.current = { start: next.start, end: next.end };
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.start, next.end); });
  };

  return (
    <form
      onSubmit={submit}
      onDragOver={(e) => { if (freeText) e.preventDefault(); }}
      onDrop={(e) => { if (!freeText) return; e.preventDefault(); void takePhoto(e.dataTransfer.files?.[0]); }}
      className="space-y-2 border-t border-gray-200 bg-white p-3"
      aria-label="Reply to the customer"
    >
      {freeText ? (
        <>
          {photo && (
            <div className="flex items-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob: URL) */}
              <img src={photo.url} alt="Photo to send" className="max-h-40 rounded-md border border-gray-200 object-contain" />
              <button type="button" onClick={() => setPhoto(null)} aria-label="Remove the photo" className="rounded-full p-1 text-gray-500 hover:bg-gray-100">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          )}
          <label htmlFor="wa-reply" className="sr-only">{photo ? 'Caption for the photo' : 'Your reply'}</label>
          <textarea
            id="wa-reply"
            ref={box}
            onBlur={(e) => { caret.current = { start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd }; }}
            value={text}
            onChange={(e) => { setText(e.target.value); if (original !== null) setOriginal(null); }}
            onPaste={onPaste}
            // Like WhatsApp: Enter sends, Shift+Enter starts a new line.
            // isComposing / keyCode 229: the Enter that finishes a word in a Malayalam or
            // Hindi keyboard (Safari reports it only as 229) — not a send.
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) submit(e); }}
            maxLength={photo ? 1024 : 4096}
            rows={3}
            placeholder={photo ? 'Add a caption (optional)…' : 'Write your reply… (paste a photo here too)'}
            className="w-full resize-y rounded-lg border border-gray-300 p-2 text-sm focus:border-gray-900 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              aria-label="Choose a photo"
              onChange={(e) => { void takePhoto(e.target.files?.[0]); e.target.value = ''; }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={send.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              <ImagePlus className="h-4 w-4" aria-hidden /> Photo
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowEmoji((v) => !v)}
                disabled={send.isPending}
                aria-expanded={showEmoji}
                aria-label="Add an emoji"
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
              >
                <Smile className="h-4 w-4" aria-hidden /> Emoji
              </button>
              {showEmoji && (
                <EmojiPicker
                  className="absolute bottom-full left-0 mb-2"
                  onPick={addEmoji}
                  onClose={() => setShowEmoji(false)}
                />
              )}
            </div>
            <label htmlFor="wa-translate-lang" className="sr-only">Language to translate your reply into</label>
            <select
              id="wa-translate-lang"
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="rounded-lg border border-gray-300 px-2 py-1 text-sm"
            >
              <option value="">Translate to…</option>
              {REPLY_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
            <button
              type="button"
              disabled={!lang || !text.trim() || translate.isPending || send.isPending}
              onClick={() => translate.mutate({ text, language: lang })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              {translate.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Languages className="h-4 w-4" aria-hidden />}
              {lang ? `Translate to ${langName.replace(/ \(.*\)$/, '')}` : 'Translate'}
            </button>
            {original !== null && (
              <button
                type="button"
                onClick={() => { setText(original); setOriginal(null); setNote(''); }}
                className="inline-flex items-center gap-1 text-sm text-gray-600 hover:underline"
              >
                <Undo2 className="h-4 w-4" aria-hidden /> Back to my text
              </button>
            )}
            {chat.customerLanguage?.name && (
              <span className="text-xs text-gray-500">Customer writes in {chat.customerLanguage.name}.</span>
            )}
          </div>
          {reply.windowClosesAt && (
            <p className="text-xs text-gray-500">You can write freely until {formatDateTimeIST(reply.windowClosesAt)}. After that, WhatsApp allows only an approved template.</p>
          )}
        </>
      ) : (
        <div className="space-y-2">
          <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
            It has been more than 24 hours since this customer last wrote, so WhatsApp allows only an approved template. Once they reply, you can write freely again.
          </p>
          {templates.isLoading && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading templates…</p>}
          {!templates.isLoading && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <button
                type="button"
                onClick={() => refresh.mutate()}
                disabled={refresh.isPending}
                className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refresh.isPending ? 'animate-spin' : ''}`} aria-hidden />
                {refresh.isPending ? 'Checking Waplify…' : 'Refresh list'}
              </button>
              <span>Can&apos;t find a template that was just approved? Press Refresh list.</span>
              {templates.data?.fetchedAt && <span>Last checked {formatDateTimeIST(templates.data.fetchedAt)}.</span>}
            </div>
          )}
          {refresh.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(refresh.error, 'Could not refresh the list. Try again in a minute.')}</p>}
          {templates.data?.reason && <p role="alert" className="text-sm text-red-700">{templates.data.reason}</p>}
          {templates.data && templates.data.templates.length === 0 && !templates.data.reason && (
            <p className="text-sm text-gray-600">No approved templates yet. They are added and approved in Waplify.</p>
          )}
          {!!templates.data?.templates.length && (
            <>
              <label htmlFor="wa-template" className="block text-sm font-medium text-gray-700">Send a template</label>
              <select
                id="wa-template"
                value={template}
                onChange={(e) => {
                  const t = templates.data?.templates.find((x) => x.name === e.target.value);
                  setTemplate(e.target.value);
                  setParams(Array.from({ length: t?.variables ?? 0 }, () => ''));
                }}
                className="w-full rounded-lg border border-gray-300 p-2 text-sm"
              >
                <option value="">Pick a template…</option>
                {templates.data.templates.map((t) => <option key={t.name} value={t.name}>{t.name.replace(/_/g, ' ')}</option>)}
              </select>
              {picked && (
                <>
                  {params.map((p, i) => (
                    <input
                      key={i}
                      aria-label={`Blank ${i + 1}`}
                      value={p}
                      maxLength={500}
                      onChange={(e) => setParams((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
                      placeholder={`Blank {{${i + 1}}}`}
                      className="w-full rounded-lg border border-gray-300 p-2 text-sm"
                    />
                  ))}
                  <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-2 text-sm text-gray-800">{fillTemplate(picked.body, params)}</p>
                </>
              )}
            </>
          )}
          {!!templates.data?.unavailable?.length && (
            <details className="text-sm text-gray-600">
              <summary className="cursor-pointer">{templates.data.unavailable.length} other template{templates.data.unavailable.length === 1 ? '' : 's'} can&apos;t be sent from here — see why</summary>
              <ul className="mt-1 space-y-1">
                {templates.data.unavailable.map((u) => (
                  <li key={u.name}><span className="font-medium text-gray-800">{u.name.replace(/_/g, ' ')}</span>: {u.why}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {note && <p role="status" className="text-sm text-gray-600">{note}</p>}
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={send.isPending || (freeText ? !text.trim() && !photo : !canSendTemplate)}
          className="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
        >
          {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          Send on WhatsApp
        </button>
      </div>
    </form>
  );
}
