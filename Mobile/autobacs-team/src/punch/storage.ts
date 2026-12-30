/**
 * Phone storage for the punch queue: a JSON file per key in the app's private
 * documents folder (not the cache, which the OS may purge while a punch waits),
 * and a private folder for queued face frames. Expo web (preview only) uses
 * localStorage and keeps no frames.
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import type { Frame } from '../api/types';
import type { JsonStore } from './queue';

const isWeb = Platform.OS === 'web';

export const fileStore: JsonStore = {
  async read<T>(key: string): Promise<T | null> {
    try {
      if (isWeb) {
        const raw = globalThis.localStorage?.getItem(`autobacs-team.${key}`);
        return raw ? (JSON.parse(raw) as T) : null;
      }
      const f = new File(Paths.document, `${key}.json`);
      if (!f.exists) return null;
      return JSON.parse(await f.text()) as T;
    } catch {
      return null; // a corrupt file must not stop the app; the server is the record
    }
  },
  async write(key: string, value: unknown): Promise<void> {
    const raw = JSON.stringify(value);
    if (isWeb) {
      globalThis.localStorage?.setItem(`autobacs-team.${key}`, raw);
      return;
    }
    const f = new File(Paths.document, `${key}.json`);
    if (!f.exists) f.create();
    f.write(raw);
  },
};

function framesDir(): Directory {
  const d = new Directory(Paths.document, 'punch-frames');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

/**
 * Move freshly captured frames out of the cache so they survive until sent.
 * `move()` finishes later and only then does `uri` say where the file is: without
 * the `await` the queue kept the OLD address and the punch could never be sent.
 */
export async function keepFramesForQueue(frames: Frame[]): Promise<Frame[]> {
  if (isWeb) return frames;
  const kept: Frame[] = [];
  for (const fr of frames) {
    const f = new File(fr.uri);
    try {
      await f.move(framesDir());
    } catch {
      // Not moved (disk full…): it is still where it was, and `uri` says so.
    }
    kept.push({ uri: f.uri, mimeType: fr.mimeType });
  }
  return kept;
}

const nameOf = (uri: string) => uri.split('/').pop() ?? uri;

/**
 * Where the frames of a waiting punch really are, or null when one is gone. A
 * punch saved before 30 Dec 2026 may name the old place; the file kept its name.
 */
export async function findFrames(frames: Frame[]): Promise<Frame[] | null> {
  if (isWeb) return frames;
  const found: Frame[] = [];
  for (const fr of frames) {
    const here = [new File(fr.uri), new File(framesDir(), nameOf(fr.uri))].find((f) => f.exists);
    if (!here) return null;
    found.push({ ...fr, uri: here.uri });
  }
  return found;
}

/** Delete frames from the phone (after upload, refusal, expiry or cancel). */
export async function deleteFrames(frames: Frame[]): Promise<void> {
  if (isWeb) return;
  for (const fr of frames) {
    try {
      const f = new File(fr.uri);
      if (f.exists) f.delete();
    } catch {
      // Best effort; the startup sweep below catches anything left.
    }
  }
}

/** Remove frames no queued punch refers to (e.g. the app died mid-capture). */
export async function sweepOrphanFrames(keep: Set<string>): Promise<void> {
  if (isWeb) return;
  // By name: a waiting punch may still hold the address its photo had before it was moved.
  const names = new Set([...keep].map(nameOf));
  try {
    for (const entry of framesDir().list()) {
      if (entry instanceof File && !names.has(nameOf(entry.uri))) entry.delete();
    }
  } catch {
    /* best effort */
  }
}

/** Download a file with auth headers into the cache; returns its uri. */
export async function downloadToCache(url: string, headers: Record<string, string>, fileName: string): Promise<string> {
  const dest = new File(Paths.cache, fileName);
  if (dest.exists) dest.delete();
  const out = await File.downloadFileAsync(url, dest, { headers });
  return out.uri;
}

/** A file on the phone's disk as bytes, for an upload (see `filePart` in the API). */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  if (!file.exists) throw new Error('The file to send is no longer on this phone. Please try again.');
  return file.bytes();
}
