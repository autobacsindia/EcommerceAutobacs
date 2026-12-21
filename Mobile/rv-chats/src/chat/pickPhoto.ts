/** One square photo from the camera or gallery (my photo, a group's photo). Null = changed their mind. */
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export async function pickPhoto(camera: boolean): Promise<{ uri: string; name: string; mime: string } | null> {
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera not allowed', 'Allow the camera for RV Chats in your phone settings to take a photo.');
      return null;
    }
  }
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  };
  const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = r.canceled ? null : r.assets[0];
  return a ? { uri: a.uri, name: a.fileName || 'photo.jpg', mime: a.mimeType || 'image/jpeg' } : null;
}
