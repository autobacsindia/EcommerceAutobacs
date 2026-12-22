/**
 * This phone's own copies of files that still have to be sent.
 *
 * Pickers and the share menu hand over files in the CACHE folder, which Android
 * may empty at any time. A message waiting for a connection needs its files to
 * outlive that (and the app being closed), so they are copied to the documents
 * folder: kept-files/<random id>/<name>. Deleted as soon as the message is sent
 * or thrown away; `sweepKept` removes anything left behind.
 */
import { Platform } from 'react-native';
import type { LocalFile } from '../api/types';
import { newClientId } from './ids';

const FOLDER = 'kept-files';
/** Copies made since the app opened: sweepKept leaves them (what they are for may not be written down yet). */
const fresh = new Set<string>();

function fs(): typeof import('expo-file-system') | null {
  if (Platform.OS === 'web') return null;
  // Lazy, so the web preview never touches the native module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-file-system') as typeof import('expo-file-system');
}

export const isKept = (uri: string): boolean => uri.includes(`/${FOLDER}/`);

/** "kept-files/<id>" of one of our copies, or null. */
export function keptFolder(uri: string): string | null {
  const m = new RegExp(`/${FOLDER}/([A-Za-z0-9-]+)/[^/]+$`).exec(uri);
  return m ? m[1] : null;
}

/** A name that is safe as one path part; the message keeps the real name. */
export const safeName = (name: string): string => name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'file';

/** Copies files so they last. null = could not copy all of them (nothing is left behind). */
export async function keepFiles(files: LocalFile[]): Promise<LocalFile[] | null> {
  const f = fs();
  if (!f) return null;
  const out: LocalFile[] = [];
  try {
    for (const x of files) {
      if (isKept(x.uri)) {
        out.push(x);
        continue;
      }
      const id = newClientId();
      fresh.add(id);
      const dir = new f.Directory(f.Paths.document, FOLDER, id);
      dir.create({ intermediates: true, idempotent: true });
      const to = new f.File(dir, safeName(x.name));
      out.push({ ...x, uri: to.uri });
      await new f.File(x.uri).copy(to);
    }
    return out;
  } catch {
    dropKept(out.filter((x) => !files.some((y) => y.uri === x.uri)));
    return null;
  }
}

/** Deletes our copies of these files (files that are not ours are left alone). */
export function dropKept(files: Pick<LocalFile, 'uri'>[]): void {
  const f = fs();
  if (!f) return;
  for (const x of files) {
    const id = keptFolder(x.uri);
    if (!id) continue;
    try {
      const dir = new f.Directory(f.Paths.document, FOLDER, id);
      if (dir.exists) dir.delete();
    } catch {
      // sweepKept tries again at the next start
    }
  }
}

/** Deletes every copy that nothing in `inUse` points at. */
export function sweepKept(inUse: string[]): void {
  const f = fs();
  if (!f) return;
  try {
    const used = new Set(inUse.map(keptFolder));
    const root = new f.Directory(f.Paths.document, FOLDER);
    if (!root.exists) return;
    for (const item of root.list()) if (!used.has(item.name) && !fresh.has(item.name)) item.delete();
  } catch {
    // best effort
  }
}

/** iPhones move an app's documents folder when it updates: point our copies at where it is now. */
export function currentPlace(file: LocalFile): LocalFile {
  const f = fs();
  const id = f && keptFolder(file.uri);
  if (!f || !id) return file;
  return { ...file, uri: new f.File(f.Paths.document, FOLDER, id, safeName(file.name)).uri };
}

/** Is any of these files no longer on the phone? */
export function anyFileGone(files: Pick<LocalFile, 'uri'>[]): boolean {
  const f = fs();
  if (!f) return false;
  return files.some((x) => {
    try {
      return !new f.File(x.uri).exists;
    } catch {
      return true;
    }
  });
}
