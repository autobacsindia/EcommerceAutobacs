import { File } from 'expo-file-system';

/** A file on the phone's disk as bytes, for `filePart`. */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  if (!file.exists) throw new Error('That photo is no longer on this phone. Please choose it again.');
  return file.bytes();
}
