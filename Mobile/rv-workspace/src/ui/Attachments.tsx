/**
 * The one way to attach files in the app: "Take photo", "Choose photo" and
 * (where the server takes one) "Choose file (PDF)". Used by dispatch proofs,
 * parcel photos, bills, return checks and task photos.
 *
 * The limits are the server's (src/lib/attachments.ts). A wrong or too-big file
 * is refused here with a plain message; whatever the server still refuses is
 * shown by the form that sends it.
 */
import { useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Frame } from '../api/types';
import { chooseFiles, choosePhotos, PICK_FAILED } from '../files/pick';
import { addFiles, isPdfFile, MAX_ATTACHMENTS_TOTAL_BYTES } from '../lib/attachments';
import { AuthImage } from '../tasks/AuthImage';
import { PhotoTaker } from '../tasks/PhotoTaker';
import { colors, radius, spacing } from '../theme';
import { Button, T } from './index';
import { Pressable } from './selectable';

/** Open the camera, the gallery or the file chooser, and hand back what fits. */
export function AttachButtons({
  files, onChange, max, pdf = true, camera = true, maxTotalBytes = MAX_ATTACHMENTS_TOTAL_BYTES, disabled,
}: {
  files: Frame[];
  onChange: (files: Frame[]) => void;
  max: number;
  /** false for photo-only fields. */
  pdf?: boolean;
  camera?: boolean;
  maxTotalBytes?: number;
  disabled?: boolean;
}) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const room = max - files.length;

  const add = (picked: Frame[]) => {
    const r = addFiles(files, picked, { pdf, max, maxTotalBytes });
    setProblem(r.problem);
    if (r.files.length !== files.length) onChange(r.files);
  };
  const pick = (run: () => Promise<Frame[]>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    run().then(add).catch(() => setProblem(PICK_FAILED)).finally(() => setBusy(false));
  };

  return (
    <View style={{ gap: spacing.sm }}>
      {room > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {camera ? <Button label="Take photo" icon="camera-outline" disabled={disabled || busy} onPress={() => { setProblem(''); setCameraOpen(true); }} /> : null}
          <Button label="Choose photo" icon="images-outline" disabled={disabled} loading={busy} onPress={() => pick(() => choosePhotos(room))} />
          {pdf ? <Button label="Choose file (PDF)" icon="document-attach-outline" disabled={disabled || busy} onPress={() => pick(() => chooseFiles(room, { pdf }))} /> : null}
        </View>
      ) : (
        <T kind="small">That is the most one upload takes ({max}).</T>
      )}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {camera ? <PhotoTaker visible={cameraOpen} onClose={() => setCameraOpen(false)} onPhoto={(f) => add([f])} /> : null}
    </View>
  );
}

/** What is attached so far: photo thumbnails and PDF tiles, each with a remove button. */
export function AttachedFiles({ files, onChange }: { files: Frame[]; onChange: (files: Frame[]) => void }) {
  if (!files.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {files.map((f, i) => (
        <View key={f.uri}>
          {isPdfFile(f) ? (
            <View style={{ width: 84, height: 84, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: 4 }}>
              <Ionicons name="document-text-outline" size={24} color={colors.bad} />
              <T kind="caption" numberOfLines={2} style={{ textAlign: 'center' }}>{f.name || 'PDF'}</T>
            </View>
          ) : (
            <AuthImage url={f.uri} style={{ width: 84, height: 84 }} />
          )}
          <Pressable
            onPress={() => onChange(files.filter((_, j) => j !== i))}
            accessibilityRole="button"
            accessibilityLabel={`Remove file ${i + 1}`}
            hitSlop={8}
            style={{ position: 'absolute', top: -6, right: -6, backgroundColor: colors.card, borderRadius: 12 }}
          >
            <Ionicons name="close-circle" size={22} color={colors.bad} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** Label + what is attached + the three buttons. */
export function AttachmentStrip({
  files, onChange, max, label, pdf = true,
}: { files: Frame[]; onChange: (files: Frame[]) => void; max: number; label: string; pdf?: boolean }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{label}</T>
      <AttachedFiles files={files} onChange={onChange} />
      <AttachButtons files={files} onChange={onChange} max={max} pdf={pdf} />
    </View>
  );
}

/** One photo from the gallery (photo-only places: a task comment, a job photo, the profile photo). */
export function ChoosePhotoButton({
  label = 'Choose photo', onPhoto, disabled, onProblem, style,
}: { label?: string; onPhoto: (f: Frame) => void; disabled?: boolean; onProblem?: (message: string) => void; style?: StyleProp<ViewStyle> }) {
  const [busy, setBusy] = useState(false);
  const run = () => {
    if (busy) return;
    setBusy(true);
    onProblem?.('');
    choosePhotos(1)
      .then((picked) => {
        const r = addFiles([], picked, { pdf: false, max: 1 });
        if (r.problem) onProblem?.(r.problem);
        else if (r.files[0]) onPhoto(r.files[0]);
      })
      .catch(() => onProblem?.(PICK_FAILED))
      .finally(() => setBusy(false));
  };
  return <Button label={label} icon="images-outline" onPress={run} loading={busy} disabled={disabled} style={style} />;
}
