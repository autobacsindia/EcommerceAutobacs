/**
 * The customer's photos and unboxing video on a return — used by "Raise a
 * return" and "Edit this return". Each file is uploaded the moment it is chosen
 * (straight to private storage, src/files/returnUpload.ts), with a progress
 * line and a Cancel button; only its reference is kept for the form.
 *
 * Photos are shrunk first (camera or gallery). A video is sent as it is, from
 * its file — up to 100 MB; a bigger one goes as a Google Drive / YouTube link.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supplyApi } from '../api';
import { choosePhotos, chooseVideo, PICK_FAILED } from '../files/pick';
import { UploadCancelled, uploadEvidence, type EvidenceUpload } from '../files/returnUpload';
import type { PickedFile } from '../lib/attachments';
import { isAllowedVideoLink } from '../lib/returnEdit';
import { evidenceProblem, RETURN_VIDEO_MAX_MB, type EvidenceRef } from '../lib/returnRaise';
import { PhotoTaker } from '../tasks/PhotoTaker';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { Pressable } from '../ui/selectable';

type Sending = { kind: 'photo' | 'video'; pct: number };

export function EvidenceFields({
  photos, onPhotos, photoRoom, slotOffset = 0, video, onVideo, videoLink, onVideoLink, videoLabel, linkLabel, onBusy, disabled,
}: {
  /** Photos uploaded in this form. */
  photos: EvidenceRef[];
  onPhotos: (p: EvidenceRef[]) => void;
  /** How many more photos fit (the return holds 5 in all). */
  photoRoom: number;
  /** Photos already on the return that stay — the next photo's slot number starts after them. */
  slotOffset?: number;
  video: EvidenceRef | null;
  onVideo: (v: EvidenceRef | null) => void;
  videoLink: string;
  onVideoLink: (v: string) => void;
  videoLabel: string;
  linkLabel: string;
  onBusy: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const [sending, setSending] = useState<Sending | null>(null);
  const [problem, setProblem] = useState('');
  const [camera, setCamera] = useState(false);
  const [picking, setPicking] = useState(false);
  const running = useRef<EvidenceUpload | null>(null);
  // The newest photos, for uploads that finish one after another.
  const latest = useRef(photos);
  useEffect(() => { latest.current = photos; }, [photos]);

  // Leaving the screen stops an upload in flight.
  useEffect(() => () => running.current?.cancel(), []);

  const busy = !!sending || picking;
  const send = async (file: PickedFile, kind: 'photo' | 'video'): Promise<boolean> => {
    const p = evidenceProblem(kind, file);
    if (p) { setProblem(p); return false; }
    setSending({ kind, pct: 0 });
    onBusy(true);
    const up = uploadEvidence(file, kind, slotOffset + latest.current.length, (slot, type) => supplyApi.returnUploadTargets(slot, type), (pct) => setSending({ kind, pct }));
    running.current = up;
    try {
      const ref = await up.done;
      if (kind === 'video') { onVideo(ref); onVideoLink(''); } else { latest.current = [...latest.current, ref]; onPhotos(latest.current); }
      return true;
    } catch (e) {
      if (!(e instanceof UploadCancelled)) setProblem(e instanceof Error && e.message ? e.message : 'Upload failed. Try again.');
      return false;
    } finally {
      running.current = null;
      setSending(null);
      onBusy(false);
    }
  };
  const sendPhotos = async (files: PickedFile[]) => {
    for (const f of files.slice(0, photoRoom)) if (!(await send(f, 'photo'))) return;
  };
  const pick = (run: () => Promise<void>) => {
    if (busy) return;
    setProblem('');
    setPicking(true);
    run().catch(() => setProblem(PICK_FAILED)).finally(() => setPicking(false));
  };

  const link = videoLink.trim();
  return (
    <View style={{ gap: spacing.sm }}>
      {photos.map((p, i) => (
        <View key={p.publicId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="image-outline" size={18} color={colors.green} />
          <T style={{ flex: 1 }} numberOfLines={1}>New: {p.name}</T>
          <Pressable onPress={() => onPhotos(photos.filter((_, j) => j !== i))} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}>
            <Ionicons name="close-circle" size={20} color={colors.bad} />
          </Pressable>
        </View>
      ))}
      {video ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="videocam-outline" size={18} color={colors.green} />
          <T style={{ flex: 1 }} numberOfLines={1}>Video: {video.name}</T>
          <Pressable onPress={() => onVideo(null)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove the video">
            <Ionicons name="close-circle" size={20} color={colors.bad} />
          </Pressable>
        </View>
      ) : null}

      {sending ? (
        <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
          <T kind="small">Uploading the {sending.kind} — {sending.pct}%</T>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' }}>
            <View style={{ height: 6, width: `${sending.pct}%`, backgroundColor: colors.green }} />
          </View>
          <Button label="Cancel upload" variant="ghost" icon="close-outline" onPress={() => running.current?.cancel()} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {photoRoom > 0 ? (
            <>
              <Button label="Take photo" icon="camera-outline" disabled={disabled || busy} onPress={() => { setProblem(''); setCamera(true); }} />
              <Button label="Choose photo" icon="images-outline" disabled={disabled} loading={picking} onPress={() => pick(async () => sendPhotos(await choosePhotos(photoRoom)))} />
            </>
          ) : null}
          <Button label={videoLabel} icon="videocam-outline" disabled={disabled || busy} onPress={() => pick(async () => { const v = await chooseVideo(); if (v) await send(v, 'video'); })} />
        </View>
      )}
      {photoRoom <= 0 ? <T kind="caption">A return holds up to 5 photos.</T> : null}
      {!video ? (
        <Field label={linkLabel} value={videoLink} onChangeText={onVideoLink} maxLength={500} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      ) : null}
      {!video && link && !isAllowedVideoLink(link) ? <T kind="small" style={{ color: colors.bad }}>Only Google Drive or YouTube links starting with https://.</T> : null}
      <T kind="caption">A video up to {RETURN_VIDEO_MAX_MB} MB uploads from the phone. Keep this screen open until it finishes.</T>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={(f) => void sendPhotos([f])} />
    </View>
  );
}
