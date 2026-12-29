import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { AVATAR_QUALITY, avatarResize } from './avatarRules';

/** The picked photo as a small upright JPEG on disk (also turns iPhone HEIC into JPEG). */
export async function prepareAvatar(photo: { uri: string; width?: number; height?: number }): Promise<string> {
  try {
    const context = ImageManipulator.manipulate(photo.uri);
    const resize = avatarResize(photo.width, photo.height);
    if (resize) context.resize(resize);
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ compress: AVATAR_QUALITY, format: SaveFormat.JPEG });
    return saved.uri;
  } catch {
    throw new Error('We could not open that photo. Please choose another one.');
  }
}
