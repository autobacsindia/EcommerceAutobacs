import { Platform, Share } from 'react-native';

/** Phone: the share sheet (WhatsApp, email, Drive…). Web: a file download. */
export async function shareCsv(name: string, csv: string) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  await Share.share({ title: name, message: csv });
}
