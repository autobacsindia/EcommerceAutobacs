/**
 * One job applicant: their answers and files, status, a reply by email and HR's notes.
 * Files open through a private link the server signs for a short time.
 */
import { useRef, useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { careersApi, errorMessage } from '../../../src/api';
import type { Applicant, ApplicantReply, ApplicantStatus, SignedFile } from '../../../src/api/careers';
import { Fact, Note, Pick, Picks } from '../../../src/calendar/ui';
import { formatDay, formatTime, istDate } from '../../../src/lib/dates';
import { newClientId } from '../../../src/lib/device';
import {
  APPLICANT_STATUSES, applicantStatus, defaultSubject, isFormatted, MESSAGE_MAX, NOTES_MAX, plainNotes, replyFailure, replyOutcome, statusQuestion, SUBJECT_MAX, type SendOutcome,
} from '../../../src/staff/careers';
import { HrGate } from '../../../src/staff/Gate';
import { spacing } from '../../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Row, Screen, SkeletonList, T } from '../../../src/ui';

const FILES: { key: keyof Applicant['files']; label: string }[] = [
  { key: 'resume', label: 'Resume' }, { key: 'support', label: 'Supporting document' }, { key: 'videoOne', label: 'Video answer 1' }, { key: 'videoTwo', label: 'Video answer 2' },
];
const megabytes = (f: SignedFile) => (f.bytes ? ` (${(f.bytes / 1_048_576).toFixed(1)} MB)` : '');

export default function ApplicantScreen() {
  return <HrGate><Loaded /></HrGate>;
}

function Loaded() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const q = useQuery({ queryKey: ['careers', 'person', id], queryFn: () => careersApi.applicant(id) });
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.data ? (
        <>
          <About a={q.data} />
          <Status a={q.data} />
          <Reply a={q.data} />
          <Notes a={q.data} />
        </>
      ) : q.isPending ? <SkeletonList rows={6} /> : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
    </Screen>
  );
}

function useApplicantChanged() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ['careers'] });
}

function About({ a }: { a: Applicant }) {
  const [problem, setProblem] = useState('');
  const files = FILES.filter((f) => a.files[f.key]?.url);
  // The link is signed for a short time, so a fresh one is asked for at the moment of opening.
  const open = useMutation({
    mutationFn: async (key: keyof Applicant['files']) => {
      const url = (await careersApi.applicant(a.id)).files[key]?.url;
      if (!url) throw new Error('This file is no longer there.');
      await Linking.openURL(url);
    },
    onMutate: () => setProblem(''),
    onError: (err) => setProblem(errorMessage(err)),
  });
  return (
    <Card style={{ gap: spacing.md }}>
      <Row>
        <View style={{ flex: 1 }}><T kind="h2">{a.fullName}</T><T kind="small">{a.roleTitle}</T></View>
        <Chip label={applicantStatus(a.status).label} tone={applicantStatus(a.status).tone} />
      </Row>
      <Fact label="Applied">{formatDay(istDate(Date.parse(a.createdAt)))}</Fact>
      <Fact label="Email">{a.email}</Fact>
      {a.city ? <Fact label="City">{a.city}</Fact> : null}
      {a.howFound ? <Fact label="How they found us">{a.howFound}</Fact> : null}
      <Fact label="What they bring">{a.whatYouBring}</Fact>
      {a.phone ? <Button label={`Call ${a.phone}`} icon="call-outline" onPress={() => void Linking.openURL(`tel:${a.phone!.replace(/[^\d+]/g, '')}`)} /> : null}
      {files.map((f) => (
        <Button key={f.key} label={`Open ${f.label.toLowerCase()}${megabytes(a.files[f.key]!)}`} icon="document-outline" disabled={open.isPending} loading={open.isPending && open.variables === f.key} onPress={() => open.mutate(f.key)} />
      ))}
      {files.length ? null : <T kind="small">No files.</T>}
      {problem ? <Note tone="bad">{problem}</Note> : null}
    </Card>
  );
}

function Status({ a }: { a: Applicant }) {
  const changed = useApplicantChanged();
  const m = useMutation({ meta: { haptic: true }, mutationFn: (next: ApplicantStatus) => careersApi.setApplicantStatus(a.id, next), onSettled: changed });
  const ask = (next: ApplicantStatus) => {
    if (next === a.status || m.isPending) return;
    Alert.alert(next === 'rejected' ? `Reject ${a.fullName}’s application?` : 'Change status', statusQuestion(a.fullName, next), [
      { text: 'No', style: 'cancel' },
      { text: next === 'rejected' ? 'Yes, reject' : 'Yes, change', style: next === 'rejected' ? 'destructive' : 'default', onPress: () => m.mutate(next) },
    ]);
  };
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Status</T>
      <Picks>{APPLICANT_STATUSES.map((s) => <Pick key={s.value} label={s.label} on={a.status === s.value} onPress={() => ask(s.value)} />)}</Picks>
      {m.isPending ? <T kind="small">Saving…</T> : null}
      {m.isError ? <Note tone="bad">{errorMessage(m.error)}</Note> : null}
    </Card>
  );
}

function Reply({ a }: { a: Applicant }) {
  const changed = useApplicantChanged();
  const [subject, setSubject] = useState(defaultSubject(a.roleTitle));
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<SendOutcome | null>(null);
  const key = useRef(newClientId());
  const sending = useRef(false);
  const settle = (out: SendOutcome) => {
    if (out.spent) key.current = newClientId();
    if (out.ok) setMessage('');
    setResult(out);
    changed();
  };
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => careersApi.reply(a.id, { key: key.current, subject: subject.trim(), message: message.trim() }),
    onSuccess: (res) => settle(replyOutcome(res, a.email)),
    onError: (err) => settle(replyFailure(err)),
    onSettled: () => { sending.current = false; },
  });
  const send = () => Alert.alert('Send reply', `Send this email to ${a.email}?`, [
    { text: 'No', style: 'cancel' },
    { text: 'Send', onPress: () => { if (!sending.current) { sending.current = true; setResult(null); m.mutate(); } } },
  ]);
  const replies = result?.replies ?? a.replies ?? [];
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Reply by email</T>
      <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={SUBJECT_MAX} />
      <Field label="Message" value={message} onChangeText={setMessage} maxLength={MESSAGE_MAX} multiline style={{ minHeight: 110, textAlignVertical: 'top' }} />
      {result ? <Note tone={result.ok ? 'info' : 'bad'}>{result.text}</Note> : null}
      <Button label="Send reply" variant="primary" loading={m.isPending} disabled={!subject.trim() || !message.trim()} onPress={send} />
      {replies.length ? <T kind="label">Replies</T> : null}
      {[...replies].reverse().map((r) => <Sent key={r.key} r={r} />)}
    </Card>
  );
}

function Sent({ r }: { r: ApplicantReply }) {
  const at = r.sentAt || r.createdAt;
  return (
    <View style={{ gap: 4 }}>
      <Row>
        <T kind="bodyBold" style={{ flex: 1 }}>{r.subject}</T>
        <Chip label={r.status === 'sent' ? 'Sent' : r.status === 'failed' ? 'Not sent' : 'Sending'} tone={r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'} />
      </Row>
      <T kind="caption">{`${r.sentByName || 'Admin'} · ${formatDay(istDate(Date.parse(at)))}, ${formatTime(at)}`}</T>
      <T>{r.text}</T>
      {r.error ? <Note tone="bad">{r.error}</Note> : null}
    </View>
  );
}

function Notes({ a }: { a: Applicant }) {
  const changed = useApplicantChanged();
  const saved = a.adminNotes ?? '';
  // Only what HR typed is kept here, so a refresh behind it never wipes the box.
  const [typed, setTyped] = useState<string | null>(null);
  const m = useMutation({ meta: { haptic: true }, mutationFn: (notes: string) => careersApi.saveNotes(a.id, notes), onSuccess: changed });
  if (isFormatted(saved)) {
    return <Card style={{ gap: spacing.sm }}><T kind="label">Internal notes</T><T>{plainNotes(saved)}</T><T kind="caption">These notes were formatted on the website. Change them there.</T></Card>;
  }
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Internal notes</T>
      <Field label="Only HR and admin see these" value={typed ?? saved} onChangeText={(v) => { setTyped(v); m.reset(); }} maxLength={NOTES_MAX} multiline />
      {m.isError ? <Note tone="bad">{errorMessage(m.error)}</Note> : m.isSuccess ? <Note tone="info">Notes saved.</Note> : null}
      <Button label="Save notes" loading={m.isPending} disabled={typed === null || typed === saved} onPress={() => m.mutate(typed ?? saved)} />
    </Card>
  );
}
