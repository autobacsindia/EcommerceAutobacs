/**
 * Send a Google review screenshot (POST /google-reviews), as on RV web. "Sent" shows
 * only after the server saved it; a failed send keeps everything that was typed.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clientId, errorMessage, teamsApi, type ReviewPolicy } from '../api';
import type { Frame } from '../api/types';
import { emptyReview, reviewFormProblem, type ReviewForm } from '../lib/reviewSubmit';
import { REVIEWS_KEY } from '../work/keys';
import { colors } from '../theme';
import { Button, Field, Segmented, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { Section } from '../ui/kit';

const STARS = ['1', '2', '3', '4', '5'] as const;

export function SubmitReview({ policy, start, startOpen }: { policy: ReviewPolicy; start?: Partial<ReviewForm>; startOpen: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(startOpen);
  const [f, setF] = useState(() => emptyReview(start));
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [submitId, setSubmitId] = useState(clientId);
  const [problem, setProblem] = useState('');
  const set = (patch: Partial<ReviewForm>) => { setF((x) => ({ ...x, ...patch })); setProblem(''); };
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.submitReview(f, photos[0], submitId),
    onSuccess: () => { setF(emptyReview()); setPhotos([]); setSubmitId(clientId()); setOpen(false); },
    onSettled: () => qc.invalidateQueries({ queryKey: REVIEWS_KEY }),
  });
  const submit = () => {
    const p = reviewFormProblem(f, photos[0] ?? null, policy.maxScreenshotBytes);
    setProblem(p);
    if (!p) send.mutate();
  };

  if (!open) {
    return (
      <>
        {send.isSuccess ? <T kind="small" style={{ color: colors.green }}>Sent. The marketing head will check it; the result shows in the list below.</T> : null}
        <Button label="Send a review screenshot" icon="cloud-upload-outline" variant="primary" onPress={() => { send.reset(); setOpen(true); }} />
      </>
    );
  }
  return (
    <Section title="Send a Google review">
      <T kind="small">After the customer posts a review, take a screenshot of it and send it here. Verified reviews add points to your Roav Points.</T>
      <AttachmentStrip label="Screenshot of the review" files={photos} onChange={(x) => { setPhotos(x); setProblem(''); }} max={1} pdf={false} />
      <Field label="Customer name" placeholder="As on the review" value={f.customerName} maxLength={100} onChangeText={(customerName) => set({ customerName })} />
      <Field label="Customer phone" value={f.customerPhone} maxLength={20} keyboardType="phone-pad" onChangeText={(customerPhone) => set({ customerPhone })} />
      <T kind="caption">Name or phone is needed. The phone stops the same review being sent twice.</T>
      <Field label="Order number (optional)" value={f.orderRef} maxLength={30} autoCorrect={false} onChangeText={(orderRef) => set({ orderRef })} />
      <T kind="small">Stars you saw (optional)</T>
      <Segmented value={f.claimedStars ? (String(f.claimedStars) as (typeof STARS)[number]) : null} onChange={(v) => set({ claimedStars: Number(v) })} options={STARS.map((v) => ({ value: v, label: `${v}★` }))} />
      <Field label="Notes (optional)" value={f.notes} maxLength={1000} multiline onChangeText={(notes) => set({ notes })} />
      {problem || send.error ? <T kind="small" style={{ color: colors.bad }}>{problem || errorMessage(send.error)}</T> : null}
      <Button label="Send for checking" variant="primary" onPress={submit} loading={send.isPending} />
      <Button label="Close" variant="ghost" onPress={() => setOpen(false)} disabled={send.isPending} />
    </Section>
  );
}
