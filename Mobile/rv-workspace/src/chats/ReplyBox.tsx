/**
 * Reply to the customer on WhatsApp — RV web's ReplyBox. Every send is a REAL
 * message to a customer, so the rules are the web's, unchanged:
 *
 * - The server's `reply` decides the box (lib/whatsapp composerFor): STOP → no box;
 *   someone else's chat → who to ask; inside 24 hours of the customer's last
 *   message → free text or one photo; after → an approved template only.
 * - One send key per message (expo-crypto UUID). The server sends a key once,
 *   however often it is posted. The key changes only after the server answered;
 *   a request that never got an answer keeps it, so trying again cannot send twice.
 * - Send is disabled while a send is in flight. Nothing is shown as sent until the
 *   server confirms (RV web has no optimistic bubble either): the chat is replaced
 *   with the server's copy.
 * - Nothing is ever sent automatically: only the Send button sends. Translate only
 *   fills the box for the person to check.
 */
import { useRef, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, gtmApi, type ChatDetail, type Frame, type SendResult } from '../api';
import { formatWhen } from '../lib/dates';
import { newClientId } from '../lib/device';
import {
  afterSendError, CAPTION_MAX, canSend, composerFor, defaultReplyLanguage, fillTemplate, OUTCOME_NOTE, REPLY_LANGUAGES, TEXT_MAX,
} from '../lib/whatsapp';
import { SALES_ACTIVITY_KEY } from '../work/keys';
import { colors, font, radius, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { ChoosePhotoButton } from '../ui/Attachments';
import { FilterChip } from '../ui/premium';
import { AuthImage } from '../tasks/AuthImage';
import { PhotoTaker } from '../tasks/PhotoTaker';
import { SALES_INBOX_KEY, WA_LISTS_KEY, WA_SUMMARY_KEY, WA_TEMPLATES_KEY, waChatKey } from './keys';
import { Pressable } from '../ui/selectable';

type Body = { text: string } | { template: string; params: string[] } | { photo: Frame; caption: string };

const input = {
  borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10,
  fontFamily: font.regular, fontSize: 15, color: colors.ink, backgroundColor: colors.card,
} as const;

function Templates({ phone, picked, onPick, params, setParams }: {
  phone: string; picked: string; onPick: (name: string, vars: number) => void; params: string[]; setParams: (p: string[]) => void;
}) {
  const qc = useQueryClient();
  const [showWhy, setShowWhy] = useState(false);
  const list = useQuery({ queryKey: WA_TEMPLATES_KEY, queryFn: () => gtmApi.templates(), staleTime: 5 * 60_000 });
  // "Refresh list": Waplify pulls the templates from Meta, then we read them again.
  const refresh = useMutation({
    mutationFn: () => gtmApi.templates(true),
    onSuccess: (res) => qc.setQueryData(WA_TEMPLATES_KEY, res),
  });
  const t = list.data?.templates.find((x) => x.name === picked) ?? null;
  return (
    <View style={{ gap: spacing.sm }} key={phone}>
      <Card style={{ backgroundColor: colors.warnSoft }}>
        <T kind="small" style={{ color: colors.warn }}>
          It has been more than 24 hours since this customer last wrote, so WhatsApp allows only an approved template. Once they reply, you can write freely again.
        </T>
      </Card>
      {list.isPending ? <T kind="small">Loading templates…</T> : null}
      {list.error && !list.data ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(list.error)}</T> : null}
      {list.data ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button label={refresh.isPending ? 'Checking Waplify…' : 'Refresh list'} icon="refresh" loading={refresh.isPending} onPress={() => refresh.mutate()} />
          <T kind="caption" style={{ flex: 1 }}>
            Can’t find a template that was just approved? Press Refresh list.{list.data.fetchedAt ? ` Last checked ${formatWhen(list.data.fetchedAt)}.` : ''}
          </T>
        </View>
      ) : null}
      {refresh.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(refresh.error)}</T> : null}
      {list.data?.reason ? <T kind="small" style={{ color: colors.bad }}>{list.data.reason}</T> : null}
      {list.data && !list.data.templates.length && !list.data.reason ? (
        <T kind="small">No approved templates yet. They are added and approved in Waplify.</T>
      ) : null}
      {list.data?.templates.length ? (
        <>
          <T kind="label">Send a template</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {list.data.templates.map((x) => (
              <FilterChip key={x.name} label={x.name.replace(/_/g, ' ')} on={x.name === picked} onPress={() => onPick(x.name, x.variables)} />
            ))}
          </View>
        </>
      ) : null}
      {t ? (
        <>
          {params.map((p, i) => (
            <TextInput
              key={i}
              value={p}
              onChangeText={(v) => setParams(params.map((old, j) => (j === i ? v : old)))}
              placeholder={`Blank {{${i + 1}}}`}
              placeholderTextColor={colors.muted}
              maxLength={500}
              accessibilityLabel={`Blank ${i + 1}`}
              style={input}
            />
          ))}
          <Card><T selectable>{fillTemplate(t.body, params)}</T></Card>
        </>
      ) : null}
      {list.data?.unavailable?.length ? (
        <View style={{ gap: 4 }}>
          <Pressable onPress={() => setShowWhy((v) => !v)} accessibilityRole="button" hitSlop={6}>
            <T kind="small" style={{ color: colors.info }}>
              {list.data.unavailable.length} other template{list.data.unavailable.length === 1 ? '' : 's'} can’t be sent from here — {showWhy ? 'hide' : 'see why'}
            </T>
          </Pressable>
          {showWhy ? list.data.unavailable.map((u) => (
            <T key={u.name} kind="small"><T kind="label">{u.name.replace(/_/g, ' ')}</T>: {u.why}</T>
          )) : null}
        </View>
      ) : null}
    </View>
  );
}

export function ReplyBox({ chat }: { chat: ChatDetail }) {
  const qc = useQueryClient();
  const phone = chat.phone;
  const key = useRef(newClientId());
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Frame | null>(null);
  const [camera, setCamera] = useState(false);
  const [template, setTemplate] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [lang, setLang] = useState(() => defaultReplyLanguage(chat.customerLanguage));
  const [showLangs, setShowLangs] = useState(false);
  const [original, setOriginal] = useState<string | null>(null);
  const composer = composerFor(chat.reply);
  const templates = useQuery({ queryKey: WA_TEMPLATES_KEY, queryFn: () => gtmApi.templates(), staleTime: 5 * 60_000, enabled: composer === 'template' });
  const picked = templates.data?.templates.find((t) => t.name === template) ?? null;

  const refreshAround = () => {
    void qc.invalidateQueries({ queryKey: WA_LISTS_KEY });
    void qc.invalidateQueries({ queryKey: WA_SUMMARY_KEY });
    void qc.invalidateQueries({ queryKey: SALES_INBOX_KEY });
    void qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY });
  };

  const send = useMutation({
    mutationFn: (body: Body): Promise<SendResult> => ('photo' in body
      ? gtmApi.sendPhoto(phone, body.photo, body.caption, key.current)
      : gtmApi.sendReply(phone, body, key.current)),
    meta: { haptic: true },
    onSuccess: (res) => {
      key.current = newClientId();
      setError('');
      setNote(OUTCOME_NOTE[res.outcome] ?? '');
      setText(''); setOriginal(null); setTemplate(''); setParams([]); setPhoto(null);
      // A sent reply may come back without the chat (it could not be re-read): fetch it.
      if (res.chat) qc.setQueryData(waChatKey(phone), res.chat);
      else void qc.invalidateQueries({ queryKey: waChatKey(phone) });
      refreshAround();
    },
    onError: (e) => {
      const r = afterSendError(e instanceof ApiError ? e : null);
      if (r.newKey) key.current = newClientId();
      void qc.invalidateQueries({ queryKey: waChatKey(phone) });
      if (r.checking) {
        // WhatsApp was slow: it may still go out, and the chat shows "Sending…" meanwhile.
        // Clear the box so one more press cannot send it twice.
        setError(''); setNote(r.note); setText(''); setOriginal(null); setPhoto(null);
        return;
      }
      setNote('');
      setError(errorMessage(e));
    },
  });

  const translate = useMutation({
    mutationFn: (b: { text: string; language: string }) => gtmApi.translateReply(phone, b.text, b.language),
    onSuccess: (res, b) => {
      setError('');
      setOriginal(b.text);
      setText(res.text);
      setNote(`Translated to ${res.language}. Check it, then press Send.`);
    },
    onError: (e) => { setNote(''); setError(`${errorMessage(e)} Your text is unchanged.`); },
  });

  if (composer === 'none') return null;
  if (composer === 'opted_out') {
    return <Card><T kind="small">This customer replied STOP, so WhatsApp messages to them are off. They can turn them back on by sending START.</T></Card>;
  }
  if (composer === 'not_allowed') {
    return <Card><T kind="small">This chat is {chat.owner?.name || 'someone else'}’s. Only they, the GTM head or the admin can reply. Ask the GTM head to move it to you.</T></Card>;
  }

  const ready = canSend({ composer, sending: send.isPending, text, hasPhoto: !!photo, template: picked, params });
  const submit = () => {
    if (!ready || send.isPending) return;
    if (composer === 'free') send.mutate(photo ? { photo, caption: text } : { text });
    else if (picked) send.mutate({ template: picked.name, params });
  };
  const langName = (REPLY_LANGUAGES.find((l) => l.code === lang)?.name ?? '').replace(/ \(.*\)$/, '');
  const max = photo ? CAPTION_MAX : TEXT_MAX;

  return (
    <View style={{ gap: spacing.sm }}>
      {composer === 'free' ? (
        <>
          {photo ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <AuthImage url={photo.uri} style={{ width: 72, height: 72 }} />
              <Button label="Remove photo" variant="ghost" icon="close" onPress={() => setPhoto(null)} disabled={send.isPending} />
            </View>
          ) : null}
          <TextInput
            value={text}
            onChangeText={(v) => { setText(v); if (original !== null) setOriginal(null); }}
            placeholder={photo ? 'Add a caption (optional)…' : 'Write your reply…'}
            placeholderTextColor={colors.muted}
            multiline
            maxLength={max}
            accessibilityLabel={photo ? 'Caption for the photo' : 'Your reply'}
            style={[input, { minHeight: 48, maxHeight: 140, textAlignVertical: 'top' }]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
            <Button label="Camera" icon="camera-outline" onPress={() => setCamera(true)} disabled={send.isPending} />
            <ChoosePhotoButton label="Photo" onPhoto={(f) => { setPhoto(f); setError(''); }} onProblem={setError} disabled={send.isPending} />
            <Button label={lang ? `Translate to ${langName}` : 'Translate'} icon="language-outline" loading={translate.isPending}
              disabled={!text.trim() || send.isPending}
              onPress={() => (lang ? translate.mutate({ text, language: lang }) : setShowLangs(true))} />
            <Button label={lang ? 'Language' : 'Pick language'} variant="ghost" onPress={() => setShowLangs((v) => !v)} />
            {original !== null ? (
              <Button label="Back to my text" icon="arrow-undo-outline" variant="ghost" onPress={() => { setText(original); setOriginal(null); setNote(''); }} />
            ) : null}
          </ScrollView>
          {showLangs ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {REPLY_LANGUAGES.map((l) => (
                <FilterChip key={l.code} label={l.name} on={l.code === lang} onPress={() => { setLang(l.code); setShowLangs(false); }} />
              ))}
            </View>
          ) : null}
          {chat.customerLanguage?.name ? <T kind="caption">Customer writes in {chat.customerLanguage.name}.</T> : null}
          {chat.reply?.windowClosesAt ? (
            <T kind="caption">You can write freely until {formatWhen(chat.reply.windowClosesAt)}. After that, WhatsApp allows only an approved template.</T>
          ) : null}
          <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={(f) => { setPhoto(f); setError(''); }} />
        </>
      ) : (
        <Templates
          phone={phone}
          picked={template}
          onPick={(name, vars) => { setTemplate(name); setParams(Array.from({ length: vars }, () => '')); }}
          params={params}
          setParams={setParams}
        />
      )}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      {note ? <T kind="small" style={{ color: colors.info }}>{note}</T> : null}
      <Button label="Send on WhatsApp" icon="send" variant="primary" loading={send.isPending} disabled={!ready} onPress={submit} />
    </View>
  );
}
