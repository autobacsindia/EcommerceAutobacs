'use client';

import { useState } from 'react';
import { Loader2, Pencil } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import PhotoEditor from '@/components/profile/PhotoEditor';
import { chatKeys } from '@/hooks/queries/keys';
import apiClient from '@/lib/api-client';
import { submitMultipart, parseApiResponse } from '@/lib/multipartResponse';
import { ChannelIcon } from './chatUi';
import { chatErrorText } from './chatErrors';
import { useUpdateGroup, type ChatChannel } from '@/hooks/queries/useTeamChat';
import { TextLimitNote } from '@/components/ui/TextLimitNote';
import { isOverLimit } from '@/lib/textLimit';
import { CHAT_SPACE_DESCRIPTION_MAX, CHAT_SPACE_NAME_MAX } from './chatLimits';

/** The group's photo, kept on the server beside its files. */
const groupPhoto = (channelId: string) => ({
  save: async (photo: Blob) => {
    const fd = new FormData();
    fd.append('files', photo, 'group.jpg');
    const res = await submitMultipart(`/api/v1/chat/channels/${channelId}/photo`, 'POST', fd);
    const data = (await parseApiResponse(res)) as { message?: string; photoUrl?: string };
    if (!res.ok || !data.photoUrl) throw new Error(data.message || 'Could not save the photo. Please try again.');
    return data.photoUrl;
  },
  remove: () => apiClient.delete(`/chat/channels/${channelId}/photo`),
});

/** A custom group's photo, name and description. Whoever runs the group can change them; everyone in it can read them. */
export default function GroupDetails({ channel }: { channel: ChatChannel }) {
  const qc = useQueryClient();
  const mayEdit = channel.canEditDetails ?? channel.canManageMembers;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const save = useUpdateGroup();

  const open = () => {
    setName(channel.name);
    setDescription(channel.description);
    save.reset();
    setEditing(true);
  };
  const changed = name.trim() !== channel.name || description.trim() !== channel.description;
  const invalid = name.trim().length < 2 || isOverLimit(name.trim(), CHAT_SPACE_NAME_MAX) || isOverLimit(description.trim(), CHAT_SPACE_DESCRIPTION_MAX);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (invalid || !changed || save.isPending) return;
    save.mutate({
      channelId: channel.id,
      ...(name.trim() !== channel.name ? { name: name.trim() } : {}),
      ...(description.trim() !== channel.description ? { description: description.trim() } : {}),
    }, { onSuccess: () => setEditing(false) });
  };

  if (!editing) {
    return (
      <section className="flex items-start justify-between gap-3 rounded-xl border border-gray-200 p-3">
        <ChannelIcon channel={channel} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold text-gray-900">#{channel.name}</h3>
          <p className={`mt-0.5 whitespace-pre-wrap break-words text-sm ${channel.description ? 'text-gray-700' : 'text-gray-500'}`}>
            {channel.description || 'No description yet'}
          </p>
        </div>
        {mayEdit && (
          <button type="button" onClick={open}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50">
            <Pencil className="h-4 w-4" aria-hidden="true" /> Edit group
          </button>
        )}
      </section>
    );
  }

  const field = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
  return (
    <div className="space-y-4 rounded-xl border border-gray-200 p-3">
    <PhotoEditor
      name={channel.name}
      photoUrl={channel.photoUrl ?? ''}
      store={groupPhoto(channel.id)}
      onChanged={() => qc.invalidateQueries({ queryKey: chatKeys.channels() })}
      buttonClassName="border-gray-300 bg-white text-gray-800 hover:bg-gray-50"
    />
    <form onSubmit={submit} className="space-y-3" aria-label="Edit group">
      {save.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(save.error, 'Could not save. Please check your connection and try again.')}</p>}
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-gray-700">Group name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus className={field} />
        <TextLimitNote value={name.trim()} max={CHAT_SPACE_NAME_MAX} />
        <span className="mt-1 block text-xs text-gray-500">Saved in small letters with dashes, like team-leads.</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-gray-700">What is it for? (optional)</span>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className={`${field} resize-y`} />
        <TextLimitNote value={description.trim()} max={CHAT_SPACE_DESCRIPTION_MAX} />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={invalid || !changed || save.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
        </button>
        <button type="button" onClick={() => setEditing(false)} disabled={save.isPending} className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
    </div>
  );
}
