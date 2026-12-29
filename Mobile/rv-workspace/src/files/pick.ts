/**
 * Choose a photo or a file from the phone (expo-image-picker /
 * expo-document-picker). Both also work in the web preview, where they open the
 * browser's own file chooser.
 *
 * A chosen photo is shrunk to a 1280 px JPEG, exactly like a camera photo, so
 * every picture the app sends is the same small size. A PDF is sent as it is.
 * Nothing about a file (name, contents) is logged.
 */
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { kindOf, type PickedFile } from '../lib/attachments';
import { TASK_PICK_TYPES, taskFileType } from '../lib/taskFiles';
import { onTrip } from '../settings/lockRules';

export const PICK_FAILED = 'Could not open that file. Try again, or choose another one.';

/** The size of a local file, when the phone can tell (undefined in the web preview). */
function sizeOf(uri: string): number | undefined {
  if (Platform.OS === 'web') return undefined;
  try {
    const f = new File(uri);
    return f.exists ? f.size ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

async function blobSize(uri: string): Promise<number | undefined> {
  try {
    return (await (await fetch(uri)).blob()).size;
  } catch {
    return undefined;
  }
}

/** Any picture → a 1280 px wide JPEG. The original is left alone (it is the person's own file). */
async function shrink(uri: string, name?: string | null): Promise<PickedFile> {
  const img = await ImageManipulator.manipulate(uri).resize({ width: 1280 }).renderAsync();
  const out = await img.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
  const base = String(name || '').replace(/\.[^.]*$/, '');
  return {
    uri: out.uri,
    mimeType: 'image/jpeg',
    name: base ? `${base}.jpg` : undefined,
    size: Platform.OS === 'web' ? await blobSize(out.uri) : sizeOf(out.uri),
  };
}

/** Photos from the phone's gallery (no permission needed: the system's own photo chooser). [] when cancelled. */
export async function choosePhotos(max: number): Promise<PickedFile[]> {
  const res = await onTrip(() => ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: max > 1,
    selectionLimit: max > 1 ? max : 1,
    quality: 1,
    exif: false,
  }));
  if (res.canceled) return [];
  const out: PickedFile[] = [];
  for (const a of res.assets.slice(0, Math.max(1, max))) out.push(await shrink(a.uri, a.fileName));
  return out;
}

/**
 * Files from the phone: PDFs, and photos saved as files. A photo is shrunk; a
 * PDF is passed on as it is with its name and size. Anything else comes back
 * untouched so the caller's check can say why it is refused. [] when cancelled.
 */
export async function chooseFiles(max: number, opts: { pdf: boolean }): Promise<PickedFile[]> {
  const res = await onTrip(() => DocumentPicker.getDocumentAsync({
    type: opts.pdf ? ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] : ['image/jpeg', 'image/png', 'image/webp'],
    multiple: max > 1,
    copyToCacheDirectory: true,
  }));
  if (res.canceled) return [];
  const out: PickedFile[] = [];
  for (const a of res.assets) {
    const picked: PickedFile = { uri: a.uri, mimeType: a.mimeType || '', name: a.name, size: a.size ?? sizeOf(a.uri) };
    out.push(kindOf(picked) === 'photo' ? await shrink(a.uri, a.name) : picked);
  }
  return out;
}

/** One video from the gallery, untouched (it is uploaded straight from its file). null when cancelled. */
export async function chooseVideo(): Promise<PickedFile | null> {
  const res = await onTrip(() => ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsMultipleSelection: false, quality: 1 }));
  if (res.canceled || !res.assets[0]) return null;
  const a = res.assets[0];
  return {
    uri: a.uri,
    mimeType: a.mimeType || '',
    name: a.fileName || undefined,
    size: a.fileSize ?? a.file?.size ?? sizeOf(a.uri),
  };
}

/** Any file a task takes (photos, videos, PDFs, spreadsheets, Word, text). Photos are shrunk; the rest go as they are. */
export async function chooseTaskFiles(max: number): Promise<PickedFile[]> {
  const res = await onTrip(() => DocumentPicker.getDocumentAsync({ type: TASK_PICK_TYPES, multiple: max > 1, copyToCacheDirectory: true }));
  if (res.canceled) return [];
  const out: PickedFile[] = [];
  for (const a of res.assets) {
    const picked: PickedFile = { uri: a.uri, mimeType: a.mimeType || '', name: a.name, size: a.size ?? sizeOf(a.uri) };
    const type = taskFileType(picked);
    // A GIF would lose its movement as a JPEG.
    out.push(type.startsWith('image/') && type !== 'image/gif' ? await shrink(a.uri, a.name) : picked);
  }
  return out;
}
