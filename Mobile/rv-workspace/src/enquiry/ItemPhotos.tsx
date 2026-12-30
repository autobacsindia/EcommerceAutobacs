/**
 * One item's photos on a supplier enquiry (RV web EnquiryForm PhotoPicker + EnquiryDetail Photos):
 *   POST   /supplier-enquiries/:id/items/:itemId/photos   `photo`, up to 3 for each item
 *   DELETE /supplier-enquiries/:id/photos/:photoId
 * A WhatsApp link carries text only, so each photo can be sent with the phone's share sheet.
 * Uploaded photos are private: they are read with the person's own sign-in.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplyApi, tasksApi, type EnquiryFull, type EnquiryItemFull, type Frame } from '../api';
import { sharePhoto } from '../files/sharePhoto';
import { ENQUIRY_PHOTOS_MAX, itemPhotoFiles } from '../lib/supply';
import { localName } from '../lib/taskFiles';
import { FileList } from '../tasks/TaskFiles';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { AttachButtons, AttachedFiles } from '../ui/Attachments';
import { enquiryKey } from '../work/keys';

export function ItemPhotos({ e, item, onSaved }: { e: EnquiryFull; item: EnquiryItemFull; onSaved: (next: EnquiryFull) => void }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Frame[]>([]);
  const files = itemPhotoFiles(e.id, item);
  const closed = e.status === 'closed';
  const room = closed ? 0 : ENQUIRY_PHOTOS_MAX - files.length;
  // A lost answer may still have saved the photos: read the enquiry again before another try.
  const reread = () => void qc.invalidateQueries({ queryKey: enquiryKey(e.id) });
  const add = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.addEnquiryPhotos(e.id, item.id, picked),
    onSuccess: (next) => { setPicked([]); setAdding(false); onSaved(next); },
    onError: reread,
  });
  const remove = useMutation({ meta: { haptic: true }, mutationFn: (photoId: string) => supplyApi.removeEnquiryPhoto(e.id, photoId), onSuccess: onSaved, onError: reread });
  const share = useMutation({
    mutationFn: async (f: (typeof files)[number]) => sharePhoto(await tasksApi.downloadFile(f.url, localName(f)), item.name, f.mime),
  });
  const busy = add.isPending || remove.isPending;
  const error = add.error ?? remove.error ?? share.error;
  if (!item.image && !files.length && room <= 0) return null;
  return (
    <View style={{ gap: spacing.sm, paddingTop: 4 }}>
      {item.image ? (
        <View style={{ gap: 2 }}>
          {/* The catalogue photo is public: no sign-in goes with this request. */}
          <Image source={{ uri: item.image }} style={{ width: 84, height: 84, borderRadius: radius.md, backgroundColor: colors.line }} accessibilityLabel={`${item.name} (catalogue)`} />
          <T kind="caption">Catalogue photo. It goes in the message as a link.</T>
        </View>
      ) : null}
      <FileList files={files} busy={busy} photoSize={84} onRemove={(f) => (closed ? undefined : () => remove.mutate(files.find((x) => x.url === f.url)!.id))} />
      {files.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {files.map((f, i) => (
            <Button key={f.id} label={files.length > 1 ? `Share photo ${i + 1}` : 'Share photo'} icon="share-outline" variant="ghost" disabled={share.isPending}
              loading={share.isPending && share.variables?.id === f.id} onPress={() => share.mutate(f)} />
          ))}
        </View>
      ) : null}
      {adding && room > 0 ? (
        <>
          {/* Nothing can be taken off the list while it is being sent. */}
          <View pointerEvents={add.isPending ? 'none' : 'auto'}><AttachedFiles files={picked} onChange={setPicked} /></View>
          <AttachButtons files={picked} onChange={(f) => { add.reset(); setPicked(f); }} max={room} pdf={false} disabled={add.isPending} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" style={{ flex: 1 }} disabled={add.isPending} onPress={() => { setPicked([]); setAdding(false); }} />
            <Button label="Upload" variant="primary" style={{ flex: 1 }} disabled={!picked.length} loading={add.isPending} onPress={() => add.mutate()} />
          </View>
        </>
      ) : room > 0 ? <Button label="Add photos" icon="camera-outline" disabled={busy} onPress={() => setAdding(true)} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
    </View>
  );
}
