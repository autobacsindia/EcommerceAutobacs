/**
 * Team Chat calls (/api/v1/chat — Back-end/server/routes/chat.js). Every
 * endpoint here already serves the RV web panel; the app adds none of its own
 * except the phone's notification token (PUT/DELETE /chat/push-token).
 *
 * Pure over an injected Http, so tests drive it with a fake (tests/chatApi.test.ts).
 */
import type { Http } from './http';
import { uploadTimeoutMs } from '../lib/files';
import type { TaskRules } from '../lib/makeTask';
import type { CompanyGroup,
  CallHistoryItem,
  Channel, CrossPage, DeletedGroup, GroupSettings, Me, Message, MessagePage, NotifyLevel, Person, Poll, RecentOrder, SeenBy, SendInput, SharedFile, TaskPerson, NewTask, ThreadPage, ThreadSummary,
} from './types';

const enc = encodeURIComponent;
const qs = (params: Record<string, string | number | null | undefined>): string => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${enc(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

/** A thread loads at most this many pages of 100 replies (a cheap phone must not pull thousands). */
export const THREAD_MAX_PAGES = 10;

/** `lastSeen`: person id → ISO time, for people who are not online now. */
export type Presence = { online: string[]; lastSeen: Record<string, string> };

export type ReadPart = 'chat' | 'updates' | 'all';

/** Turns a file on the phone (or a web blob: URI) into a multipart part. Injected so tests can drive it. */
export type ToPart = (f: { uri: string; name: string; mime: string }) => Promise<Blob>;

/** Reads a file on the phone's disk into memory. */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

/**
 * One file as a multipart part, for the phone.
 *
 * Expo's `fetch` (the global one since SDK 52) does NOT accept React Native's
 * old `{ uri, name, type }` part: it throws before anything is sent, which the
 * app then showed as "No internet". It accepts a part that carries its own
 * bytes, so that is what this builds. `bytes` is read only when the request is
 * sent. Same fix as the staff app (PR #931).
 */
export function filePart(uri: string, name: string, type: string, readFile: ReadFile): Blob {
  return { name, type, bytes: () => readFile(uri) } as unknown as Blob;
}

/** Multipart body for a message with files (the server's one send route takes both). */
export async function messageForm(input: SendInput, toPart: ToPart): Promise<FormData> {
  const form = new FormData();
  form.append('text', input.text);
  form.append('clientId', input.clientId);
  if (input.mentions?.length) form.append('mentions', JSON.stringify(input.mentions));
  if (input.mentionTeams?.length) form.append('mentionTeams', JSON.stringify(input.mentionTeams));
  if (input.mentionAll) form.append('mentionAll', 'true');
  if (input.orderIds?.length) form.append('orderIds', JSON.stringify(input.orderIds));
  if (input.threadRoot) form.append('threadRoot', input.threadRoot);
  if (input.quoteId) form.append('quoteId', input.quoteId);
  for (const f of input.files ?? []) {
    form.append('files', await toPart(f), f.name);
  }
  return form;
}

export function createChatApi(http: Http, toPart: ToPart) {
  return {
    login: async (identifier: string, password: string): Promise<void> => {
      // Same staff login as the panel: email, or a company-account username, in `email`.
      const data = await http.request<{ accessToken?: string; refreshToken?: string }>('/auth/login', {
        method: 'POST',
        body: { email: identifier.trim(), password },
        noAuthRetry: true,
      });
      await http.setTokens({ accessToken: data.accessToken ?? null, refreshToken: data.refreshToken ?? null, signedIn: true });
    },
    /** Finishes "Sign in with Google": the one-time code plus the secret this phone started with. */
    loginWithGoogle: async (code: string, verifier: string): Promise<void> => {
      const data = await http.request<{ accessToken?: string; refreshToken?: string }>('/auth/google/app/exchange', {
        method: 'POST',
        body: { code, verifier },
        noAuthRetry: true,
      });
      // No Bearer pair means no session: never mark the phone signed in on a half answer.
      if (!data.accessToken || !data.refreshToken) throw new Error('Google sign-in did not finish. Please try again.');
      await http.setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken, signedIn: true });
    },
    logout: () => http.logout(),

    me: () => http.get<Me>('/chat/me'),
    people: async () => (await http.get<{ people: Person[] }>('/chat/people')).people,
    channels: async () => (await http.get<{ channels: Channel[] }>('/chat/channels')).channels,
    /** Who has team chat open right now (web or phone) — the green dot — and when the others last did. */
    presence: async (): Promise<Presence> => {
      const r = await http.get<Partial<Presence>>('/chat/presence');
      return { online: r.online ?? [], lastSeen: r.lastSeen ?? {} };
    },
    // ── my profile (the same endpoints as the website's "My profile"; the server
    //    only lets a person change their own name, photo and status — never role or team) ──
    setName: (name: string) => http.put<{ user: { name: string } }>('/profile', { name }),
    /** A photo from the phone ({ uri, name, mime }); replaces the old one only after the new one is stored. */
    uploadAvatar: async (f: { uri: string; name: string; mime: string }) => {
      const form = new FormData();
      form.append('avatar', await toPart(f), f.name);
      return http.upload<{ avatar: { url: string } }>('/profile/avatar', form);
    },
    removeAvatar: () => http.del('/profile/avatar'),
    setStatus: (text: string, until: string | null) => http.put('/chat/status', { text, until }),
    clearStatus: () => http.del('/chat/status'),
    /** My calls, newest first; pass the last page's `nextBefore` for older ones. */
    callHistory: (before?: string | null) =>
      http.get<{ calls: CallHistoryItem[]; nextBefore: string | null }>(`/chat/calls${before ? `?before=${enc(before)}` : ''}`),

    messages: (channelId: string, before?: number | null) =>
      http.get<MessagePage>(`/chat/channels/${enc(channelId)}/messages${qs({ before, limit: 40 })}`),
    /**
     * A thread, oldest reply first. The server hands out 100 replies a page;
     * the rest are fetched page by page (bounded), so a long thread still shows
     * its newest replies.
     */
    thread: async (rootId: string): Promise<ThreadPage> => {
      const path = `/chat/messages/${enc(rootId)}/thread`;
      const first = await http.get<ThreadPage & { nextAfter?: number | null }>(`${path}${qs({ limit: 100 })}`);
      const replies = [...(first.replies ?? [])];
      let after = first.nextAfter ?? null;
      for (let page = 1; after != null && page < THREAD_MAX_PAGES; page += 1) {
        const next = await http.get<ThreadPage & { nextAfter?: number | null }>(`${path}${qs({ after, limit: 100 })}`);
        replies.push(...(next.replies ?? []));
        after = next.nextAfter ?? null;
      }
      return { root: first.root, replies };
    },

    /** `onlyAs`: the person who wrote it; never sent as anyone else, even if the account is switched meanwhile. */
    send: async (channelId: string, input: SendInput, onlyAs?: string): Promise<{ message: Message; thread: Message | null }> => {
      const path = `/chat/channels/${enc(channelId)}/messages`;
      if (input.files?.length) {
        const bytes = input.files.reduce((n, f) => n + (f.size ?? 0), 0);
        return http.upload(path, await messageForm(input, toPart), uploadTimeoutMs(bytes), onlyAs);
      }
      return http.post(path, {
        text: input.text,
        clientId: input.clientId,
        ...(input.mentions?.length ? { mentions: input.mentions } : {}),
        ...(input.mentionTeams?.length ? { mentionTeams: input.mentionTeams } : {}),
        ...(input.mentionAll ? { mentionAll: true } : {}),
        ...(input.orderIds?.length ? { orderIds: input.orderIds } : {}),
        ...(input.threadRoot ? { threadRoot: input.threadRoot } : {}),
        ...(input.quoteId ? { quoteId: input.quoteId } : {}),
      }, onlyAs);
    },
    /** Who has read one of my messages, and who has not yet. */
    seenBy: (messageId: string) => http.get<SeenBy>(`/chat/messages/${enc(messageId)}/seen`),
    /** 'chat' or 'updates' marks one tab of a space read (the server keeps them apart); 'all' both. */
    markRead: (channelId: string, seq: number, part: ReadPart = 'all') => http.post(`/chat/channels/${enc(channelId)}/read`, { seq, part }),
    edit: (messageId: string, text: string) => http.patch<{ message: Message }>(`/chat/messages/${enc(messageId)}`, { text }),
    remove: (messageId: string) => http.del(`/chat/messages/${enc(messageId)}`),
    /** "Delete for me": gone from my chats only (any message, any age). */
    hide: (messageId: string) => http.put(`/chat/messages/${enc(messageId)}/hide`, { on: true }),
    /** Star / unstar for me only (my private bookmarks). */
    star: (messageId: string, on: boolean) => http.put(`/chat/messages/${enc(messageId)}/star`, { on }),
    /** Pin / unpin for everyone in the conversation (the server caps pins per chat). */
    pin: (messageId: string, on: boolean) => http.put(`/chat/messages/${enc(messageId)}/pin`, { on }),
    /** Mark the conversation unread from this message on (for me only). */
    /** Copy a message into another chat ("Forwarded" label; mentions and quote are not carried). Idempotent per clientId. */
    forward: (messageId: string, channelId: string, clientId: string) =>
      http.post<{ message: Message }>(`/chat/messages/${enc(messageId)}/forward`, { channelId, clientId }),
    markUnread: (messageId: string) => http.post(`/chat/messages/${enc(messageId)}/unread`, {}),
    /** My starred messages across every chat I can still open, newest star first. */
    threads: (before?: string | null) => http.get<{ threads: ThreadSummary[]; nextBefore: string | null }>(`/chat/threads${qs({ before, limit: 25 })}`),
    starred: (before?: string | null) => http.get<CrossPage<string>>(`/chat/starred${qs({ before, limit: 25 })}`),
    react: (messageId: string, emoji: string, on: boolean) => http.post(`/chat/messages/${enc(messageId)}/reactions`, { emoji, on }),
    /** Send a poll. The same clientId on a retry = the same poll (the server makes it one). */
    createPoll: (channelId: string, input: { question: string; options: string[]; multiple: boolean; clientId: string }) =>
      http.post<{ message: Message }>(`/chat/channels/${enc(channelId)}/polls`, input),
    /** My whole choice on a poll ([] = take my vote back). Returns the server's tally. */
    vote: (messageId: string, optionIds: string[]) =>
      http.put<{ messageId: string; poll: Poll }>(`/chat/messages/${enc(messageId)}/vote`, { optionIds }),
    typing: (channelId: string, threadRoot?: string | null) =>
      http.post(`/chat/channels/${enc(channelId)}/typing`, threadRoot ? { threadRoot } : {}),
    setNotify: (channelId: string, notify: NotifyLevel) => http.put(`/chat/channels/${enc(channelId)}/notify`, { notify }),
    /** Quiet for me until a time; null un-mutes (my earlier setting applies again). */
    mute: (channelId: string, until: string | null) => http.put(`/chat/channels/${enc(channelId)}/mute`, { until }),

    openDm: async (userIds: string[]): Promise<Channel> =>
      (await http.post<{ channel: Channel }>('/chat/dm', userIds.length === 1 ? { userId: userIds[0] } : { userIds })).channel,
    /** Custom groups (the admin or the group's creator): add people / take one out. Returns the new list. */
    /** A new space (admins and team heads; Me.canCreateSpace). The server lowercases and hyphenates the name. */
    createSpace: async (input: { name: string; description?: string; memberIds: string[] }) =>
      (await http.post<{ channel: { id: string; name: string } }>('/chat/channels', input)).channel,
    /** Rename / describe a group (the admin, or a team head in it). */
    updateSpace: async (channelId: string, input: { name?: string; description?: string } & Partial<Pick<GroupSettings, 'whoPosts' | 'whoEdits' | 'whoJoins'>>) =>
      (await http.patch<{ channel: { id: string; name: string; description: string } }>(`/chat/channels/${enc(channelId)}`, input)).channel,
    setSpacePhoto: async (channelId: string, f: { uri: string; name: string; mime: string }) => {
      const form = new FormData();
      form.append('files', await toPart(f), f.name);
      return http.upload<{ photoUrl: string | null }>(`/chat/channels/${enc(channelId)}/photo`, form);
    },
    removeSpacePhoto: (channelId: string) => http.del(`/chat/channels/${enc(channelId)}/photo`),
    leaveSpace: (channelId: string) => http.post(`/chat/channels/${enc(channelId)}/leave`, {}),
    addMembers: async (channelId: string, userIds: string[]) =>
      (await http.post<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/members`, { userIds })).members,
    removeMember: async (channelId: string, userId: string) =>
      (await http.del<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/members/${enc(userId)}`)).members,
    /** Make a member a group admin, or step them down. Returns the new list. */
    setGroupAdmin: async (channelId: string, userId: string, on: boolean) =>
      (await http.put<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/admins/${enc(userId)}`, { on })).members,
    /** Make a member a moderator, or step them down. Returns the new list. */
    setModerator: async (channelId: string, userId: string, on: boolean) =>
      (await http.put<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/moderators/${enc(userId)}`, { on })).members,
    /** Groups open to everyone at work, whatever their team. */
    companyGroups: async () => (await http.get<{ groups: CompanyGroup[] }>('/chat/groups/company')).groups ?? [],
    /** Join an open group, or ask to join; then take the request back. */
    joinGroup: (channelId: string) => http.post<{ state: CompanyGroup['state'] }>(`/chat/channels/${enc(channelId)}/join`, {}),
    undoJoin: (channelId: string) => http.del<{ state: CompanyGroup['state'] }>(`/chat/channels/${enc(channelId)}/join`),
    answerJoin: (channelId: string, userId: string, accept: boolean) =>
      http.put(`/chat/channels/${enc(channelId)}/requests/${enc(userId)}`, { accept }),
    /** They become a group admin and I stop being one. */
    handOverGroup: async (channelId: string, userId: string) =>
      (await http.post<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/handover`, { userId })).members,
    deleteGroup: (channelId: string) => http.del(`/chat/channels/${enc(channelId)}`),
    /** Groups deleted for everyone, and bringing one back. Company admin only (the server checks). */
    deletedGroups: async () => (await http.get<{ groups: DeletedGroup[] }>('/chat/groups/deleted')).groups ?? [],
    restoreGroup: async (id: string) =>
      (await http.post<{ channel: { id: string; name: string } }>(`/chat/groups/${enc(id)}/restore`, {})).channel,
    /** Save (null removes) the chat's Google Meet link. */
    setMeet: (channelId: string, url: string | null) =>
      http.put<{ channelId: string; meetUrl: string | null }>(`/chat/channels/${enc(channelId)}/meet`, { url }),
    /** Newest paid orders, for "Link an order". */
    recentOrders: async () => (await http.get<{ orders: RecentOrder[] }>('/chat/orders/recent')).orders ?? [],
    groupSettings: async (channelId: string): Promise<GroupSettings> => {
      const r = await http.get<Partial<GroupSettings>>(`/chat/channels/${enc(channelId)}/members`);
      return {
        whoPosts: r.whoPosts ?? 'everyone', whoEdits: r.whoEdits ?? 'admins', whoJoins: r.whoJoins ?? 'invite',
        canOpenUp: !!r.canOpenUp, automatic: !!r.automatic, takenOut: r.takenOut ?? [], requests: r.requests ?? [],
      };
    },
    members: async (channelId: string) => (await http.get<{ members: Person[] }>(`/chat/channels/${enc(channelId)}/members`)).members,
    pins: async (channelId: string) => (await http.get<{ messages: Message[] }>(`/chat/channels/${enc(channelId)}/pins`)).messages,
    /** Everything shared in a chat, newest first; pass the last page's `nextBefore` for older ones. */
    files: (channelId: string, before?: string | null) =>
      http.get<{ files: SharedFile[]; nextBefore?: string | null }>(`/chat/channels/${enc(channelId)}/files${qs({ before })}`),

    /** Search every chat I can read, or just `channelId`. */
    search: (q: string, before?: string | null, channelId?: string | null) =>
      http.get<CrossPage<string>>(`/chat/search${qs({ q, channelId, before, limit: 25 })}`),
    mentions: (before?: string | null) => http.get<CrossPage<string>>(`/chat/mentions${qs({ before, limit: 25 })}`),

    // "Make a task" on a message: the staff Tasks API, with its own rules about who may give a task to whom.
    makeTask: async (input: NewTask) => (await http.post<{ task: { id: string; code: string } }>('/staff/tasks', input)).task,
    taskPeople: async () => (await http.get<{ people: TaskPerson[] }>('/staff/tasks/assignees')).people,
    taskRules: async () => (await http.get<{ rules: TaskRules }>('/staff/tasks/rules')).rules,

    /** callRing: this install draws its own incoming call, so the server also tells it when a ring is over. */
    registerPush: (token: string, platform: 'ios' | 'android', callRing = false) =>
      http.put('/chat/push-token', { token, platform, ...(callRing ? { callRing } : {}) }),
    unregisterPush: (token: string) => http.del('/chat/push-token', { token }),
    /** "Pause notifications" on this phone (calls still ring). until = null resumes. */
    setPushPause: (token: string, until: string | null) => http.put<{ pausedUntil: string | null }>('/chat/push-token/pause', { token, until }),
    pushPause: (token: string) => http.get<{ pausedUntil: string | null }>(`/chat/push-token/pause${qs({ token })}`),
  };
}

export type ChatApi = ReturnType<typeof createChatApi>;
