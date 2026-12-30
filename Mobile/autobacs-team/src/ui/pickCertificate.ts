/**
 * Choose a medical certificate (or another HR file): take a photo, or pick a photo/PDF from the
 * phone. Returns null when the person backs out. Android shows at most three
 * alert buttons, so the choices are Take photo / Choose photo or PDF / Cancel.
 */
import { Alert } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { onTrip } from '../settings/lockRules';
import { normaliseFile, type PickedFile } from '../lib/certificate';

export type CertSource = 'camera' | 'files';

export async function pickCertificate(source: CertSource, name = 'certificate'): Promise<PickedFile | null> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('The camera is not allowed. Allow it in Settings, or choose a photo or PDF instead.');
    const res = await onTrip(() => ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 }));
    const a = res.canceled ? null : res.assets[0];
    if (!a) return null;
    return normaliseFile({ uri: a.uri, name: a.fileName || `${name}.jpg`, mimeType: a.mimeType || 'image/jpeg', size: a.fileSize ?? null });
  }
  const res = await onTrip(() => DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false }));
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  return normaliseFile({ uri: a.uri, name: a.name, mimeType: a.mimeType || '', size: a.size ?? null });
}

/** Ask where the file comes from, then call `onSource`. */
export function askFileSource(title: string, hint: string, onSource: (s: CertSource) => void) {
  Alert.alert(title, hint, [
    { text: 'Take photo', onPress: () => onSource('camera') },
    { text: 'Choose photo or PDF', onPress: () => onSource('files') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}
export const askCertificateSource = (onSource: (s: CertSource) => void) =>
  askFileSource('Add medical certificate', 'A clear photo or PDF of the doctor’s certificate.', onSource);
