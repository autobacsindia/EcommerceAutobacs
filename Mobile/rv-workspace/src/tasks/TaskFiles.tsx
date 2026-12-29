/**
 * Files on a task, a comment or a job update. Photos show as pictures; every
 * file (PDF, video, spreadsheet, document) shows with its name and size and
 * opens in the phone's own viewer. The API serves them to signed-in staff who
 * may see the task, so the phone downloads its copy with the login first.
 */
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, tasksApi, type Frame } from '../api';
import type { TaskFile } from '../api/tasks';
import { chooseTaskFiles, choosePhotos, PICK_FAILED } from '../files/pick';
import { openDocument } from '../lib/openPdf';
import { addTaskFiles, fileIcon, localName, sizeText } from '../lib/taskFiles';
import { isImage } from '../lib/tasks';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { Pressable } from '../ui/selectable';
import { AuthImage } from './AuthImage';
import { PhotoTaker } from './PhotoTaker';

export function FileList({ files, onRemove, busy, photoSize = 96 }: {
  files: TaskFile[];
  /** Asked for each file; undefined = no remove button on it. */
  onRemove?: (f: TaskFile) => (() => void) | undefined;
  busy?: boolean;
  photoSize?: number;
}) {
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const open = async (f: TaskFile) => {
    if (opening) return;
    setOpening(f.url);
    setError('');
    try {
      await openDocument(await tasksApi.downloadFile(f.url, localName(f)), f.name, f.mime || 'application/octet-stream');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setOpening(null);
    }
  };
  if (!files.length) return null;
  const photos = files.filter(isImage);
  const others = files.filter((f) => !isImage(f));
  const removable = (f: TaskFile) => onRemove?.(f);
  const asked = files.find((f) => f.url === asking);
  return (
    <View style={{ gap: spacing.sm }}>
      {photos.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {photos.map((f) => (
            <View key={f.url} style={{ opacity: opening === f.url ? 0.5 : 1 }}>
              <AuthImage url={f.url} style={{ width: photoSize, height: photoSize, borderRadius: radius.md }} onPress={() => void open(f)} />
              {removable(f) ? (
                <Pressable onPress={() => setAsking(f.url)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`}
                  style={{ position: 'absolute', top: -6, right: -6, backgroundColor: colors.card, borderRadius: 12 }}>
                  <Ionicons name="close-circle" size={22} color={colors.bad} />
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {others.map((f) => (
        <View key={f.url} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 10, minHeight: 48, backgroundColor: colors.card }}>
          <Pressable onPress={() => void open(f)} accessibilityRole="button" accessibilityLabel={`Open ${f.name}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
            {opening === f.url ? <ActivityIndicator size="small" color={colors.muted} /> : <Ionicons name={fileIcon(f)} size={20} color={colors.muted} />}
            <View style={{ flex: 1 }}>
              <T kind="bodyBold" numberOfLines={1}>{f.name}</T>
              <T kind="caption">{[sizeText(f.size), opening === f.url ? 'Opening…' : 'Tap to open'].filter(Boolean).join(' · ')}</T>
            </View>
          </Pressable>
          {removable(f) ? (
            <Pressable onPress={() => setAsking(f.url)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`}>
              <Ionicons name="close-circle-outline" size={22} color={colors.bad} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {asked && removable(asked) ? (
        <View style={{ gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md }}>
          <T kind="small">{`Remove "${asked.name}"?`}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Keep" onPress={() => setAsking(null)} style={{ flex: 1 }} />
            <Button label="Remove" variant="danger" disabled={busy} onPress={() => { setAsking(null); removable(asked)?.(); }} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}

/** Camera, gallery or any file a task takes. Hands back everything attached so far. */
export function PickTaskFiles({ files, onChange, max, disabled }: { files: Frame[]; onChange: (f: Frame[]) => void; max: number; disabled?: boolean }) {
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const add = (picked: Frame[]) => {
    const r = addTaskFiles(files, picked, max);
    setProblem(r.problem);
    if (r.files.length !== files.length) onChange(r.files);
  };
  const pick = (run: () => Promise<Frame[]>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    run().then(add).catch(() => setProblem(PICK_FAILED)).finally(() => setBusy(false));
  };
  const off = disabled || busy || files.length >= max;
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Camera" icon="camera-outline" disabled={off} onPress={() => { setProblem(''); setCamera(true); }} style={{ flex: 1 }} />
        <Button label="Gallery" icon="images-outline" disabled={off} onPress={() => pick(() => choosePhotos(max - files.length))} style={{ flex: 1 }} />
        <Button label="File" icon="attach-outline" disabled={off} onPress={() => pick(() => chooseTaskFiles(max - files.length))} style={{ flex: 1 }} />
      </View>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={(f) => add([f])} />
    </View>
  );
}

/** Files picked but not sent yet, each with a remove button. */
export function PickedList({ files, onChange, disabled }: { files: Frame[]; onChange: (f: Frame[]) => void; disabled?: boolean }) {
  return (
    <>
      {files.map((f) => (
        <View key={f.uri} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {f.mimeType.startsWith('image/') ? <AuthImage url={f.uri} style={{ width: 40, height: 40 }} /> : <Ionicons name={fileIcon({ mime: f.mimeType })} size={24} color={colors.muted} />}
          <T kind="small" numberOfLines={1} style={{ flex: 1 }}>{[f.name || 'Photo', sizeText(f.size ?? 0)].filter(Boolean).join(' · ')}</T>
          <Pressable onPress={() => onChange(files.filter((x) => x.uri !== f.uri))} disabled={disabled} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${f.name || 'photo'}`}>
            <Ionicons name="close-circle" size={22} color={colors.bad} />
          </Pressable>
        </View>
      ))}
    </>
  );
}
