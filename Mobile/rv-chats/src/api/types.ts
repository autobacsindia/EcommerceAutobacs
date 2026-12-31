/**
 * The Team Chat API's shapes (Back-end/server/services/chatService.js —
 * personOf, shapeMessage, listChannels). The same chat the RV web panel uses,
 * so a message sent here is the same record the website shows.
 */

export type Person = {
  id: string;
  name: string;
  role: 'admin' | 'staff' | string;
  team: string | null;
  teamLabel: string | null;
  isHead: boolean;
  avatarUrl: string;
  status?: { text: string; until: string | null } | null;
  /** In a group's member list: runs the group. */
  groupAdmin?: boolean;
  /** In a group's member list: may add and remove ordinary members. */
  moderator?: boolean;
  /** In a built-in chat's member list: put in by the admin, not by their team. */
  added?: boolean;
};

export type NotifyLevel = 'all' | 'mentions' | 'off';

export type Channel = {
  id: string;
  kind: 'space' | 'dm';
  key: string | null;
  name: string;
  description: string;
  audience?: string;
  /** audience 'teams' only: the two teams, when the server sends them. */
  teams?: string[] | null;
  team: string | null;
  system: boolean;
  partner: Person | null;
  memberCount: number | null;
  group?: boolean;
  memberIds?: string[];
  canManageMembers: boolean;
  lastMessageSeq: number;
  lastMessageAt: string | null;
  lastPreview: { by: string; mine: boolean; text: string; deleted: boolean } | null;
  lastReadSeq: number;
  /** Direct messages and groups: everyone else has read up to here (✓✓). null in spaces; absent on an older server. */
  othersReadSeq?: number | null;
  unread: number;
  /** The two tabs of a space, counted apart (server: Chat vs Order updates). Absent on an older server. */
  unreadChat?: number;
  unreadUpdates?: number;
  lastReadUpdatesSeq?: number;
  /** 'off' while muted for a time, too (then `mutedUntil` says when it ends by itself). */
  notify: NotifyLevel;
  mutedUntil?: string | null;
  unreadMentions: number;
  /** Custom groups: its photo (a chat file, so it needs the sign-in header), and whether I may leave. */
  photoUrl?: string | null;
  canLeave?: boolean;
  /** Custom groups (absent from an older server): may I change its details, choose its admins and settings, write in it? */
  canEditDetails?: boolean;
  canRunGroup?: boolean;
  canPost?: boolean;
  /** Who may find and join it, and how many people are waiting (only for those who can let them in). Absent on an older server. */
  whoJoins?: JoinRule | null;
  joinRequests?: number;
  /** Groups and spaces: the saved Google Meet link, and whether I may change it. */
  meetUrl?: string | null;
  canSetMeet?: boolean;
};

export type GroupRule = 'everyone' | 'admins';
/** Only people we add / anyone at work can ask / anyone at work can join. */
export type JoinRule = 'invite' | 'ask' | 'open';
export type GroupSettings = {
  whoPosts: GroupRule;
  whoEdits: GroupRule;
  whoJoins: JoinRule;
  /** May I change who can join? */
  canOpenUp: boolean;
  /** A built-in chat: its people come from the team. */
  automatic: boolean;
  /** Built-in chat, for the admin: taken out by hand. */
  takenOut: Person[];
  /** Asked to join, for those who can let them in. */
  requests: Person[];
};
/** One row of Company groups (GET /chat/groups/company). */
export type CompanyGroup = Pick<Channel, 'id' | 'name' | 'description' | 'audience' | 'key'> & {
  memberCount: number;
  whoJoins: JoinRule;
  state: 'in' | 'asked' | 'out';
};

export type Attachment = { url: string; kind: 'image' | 'video' | 'file' | string; name: string; mime: string; size: number };

/** One row of a chat's files (GET /chat/channels/:id/files). */
export type SharedFile = Attachment & { id: string; messageId: string; seq: number; deleted: boolean; sharedAt: string; sharedBy: Person | null };

/** An order linked to a message. */
export type OrderRef = { type: string; code: string; id: string };

/** One row of the order picker (GET /chat/orders/recent). */
export type RecentOrder = { id: string; code: string; customer: string; total: number; status: string; placedAt: string };

/** A group deleted for everyone (GET /chat/groups/deleted; company admin only). */
export type DeletedGroup = { id: string; name: string; description: string; memberCount: number; deletedAt: string | null; deletedBy: string | null };

export type Reaction = { emoji: string; count: number; userIds: string[] };

/** One answer of a poll: how many chose it, and who (tallied by the server). */
export type PollOption = { id: string; text: string; count: number; userIds: string[] };
/** A poll message (the question is also its `text`, for older app builds and search). */
export type Poll = { question: string; multiple: boolean; options: PollOption[]; voterCount: number };

export type Message = {
  id: string;
  channelId: string;
  seq: number;
  kind: 'user' | 'system' | string;
  text: string;
  deleted: boolean;
  /** Removed by whoever runs the group, not by its sender. Absent from an older server. */
  deletedByAdmin?: boolean;
  sender: Person | null;
  clientId: string | null;
  attachments: Attachment[];
  mentions: string[];
  mentionTeams: string[];
  mentionAll: boolean;
  /** Orders linked to the message. Absent from an older server. */
  refs?: OrderRef[];
  quote: { id: string; seq: number; by: string; preview: string; deleted: boolean } | null;
  forwarded: { by: string; at: string } | null;
  reactions: Reaction[];
  /** Set on a poll; null once deleted. Absent from an older server. */
  poll?: Poll | null;
  pinned: { by: string; at: string } | null;
  createdAt: string;
  edited: boolean;
  /** The words before each edit, oldest first. The server sends it to the company admin only. */
  editHistory?: { text: string; editedAt: string }[];
  editableUntil: string | null;
  threadRoot: string | null;
  activitySeq: number | null;
  replyCount: number;
  lastReply: { at: string; by: string; preview: string } | null;
  starred?: boolean;
  /** Set only on search / mentions results (which span channels). */
  channel?: string;
  channelName?: string;
  channelKind?: 'space' | 'dm';
  /** A card for the first web link in the text (filled in by the server a moment after sending). */
  preview?: { url: string; title: string; description: string; site: string } | null;
  /** Client-only: still being sent / failed to send (never from the server). */
  pending?: 'sending' | 'failed';
  /** Client-only: why the server refused it (trying again will not help until something changes). */
  failReason?: string;
};

export type MessagePage = { messages: Message[]; nextBefore: number | null };
export type ThreadPage = { root: Message; replies: Message[] };
export type CrossPage<C> = { messages: Message[]; nextBefore: C | null };

/** GET /chat/threads — threads I started or replied in, latest activity first. */
export type ThreadSummary = { root: Message; channel: string; channelName: string; channelKind: 'space' | 'dm'; lastActivityAt: string; unread: number };

export type Me = { userId: string; canCreateSpace: boolean };

/** A file chosen on the phone, ready to upload (multipart). */
export type LocalFile = { uri: string; name: string; mime: string; size?: number };

export type SendInput = {
  text: string;
  clientId: string;
  mentions?: string[];
  /** Whole teams, and everyone in the chat: lib/mentions.ts says when each is allowed. */
  mentionTeams?: string[];
  mentionAll?: boolean;
  /** Orders to link (the server takes up to 5). */
  orderIds?: string[];
  threadRoot?: string | null;
  /** The message this one replies to (shown above it as a quote). */
  quoteId?: string | null;
  files?: LocalFile[];
};

/** GET /chat/messages/:id/seen — who has read up to a message (the author is never listed). */
export type SeenBy = { messageId: string; seen: Person[]; notSeen: Person[] };

/** What the live stream (GET /chat/stream) sends. Unknown types are ignored. */
export type ChatEvent =
  | { type: 'connected' | 'heartbeat' }
  | { type: 'message'; channelId: string; message: Message; thread?: Message }
  /** The link card for a message, worked out by the server a moment after it was sent. */
  | { type: 'message_preview'; channelId: string; messageId: string; threadRoot: string | null; preview: Message['preview'] }
  | { type: 'message_edited'; channelId: string; message: Message; thread?: Message }
  | { type: 'message_deleted'; channelId: string; messageId: string; byAdmin?: boolean; thread?: Message }
  | { type: 'message_reactions'; channelId: string; messageId: string; threadRoot: string | null; reactions: Reaction[] }
  | { type: 'message_poll'; channelId: string; messageId: string; threadRoot: string | null; poll: Poll }
  | { type: 'message_pinned'; channelId: string }
  | { type: 'typing'; channelId: string; threadRoot: string | null; userId: string; name: string }
  | { type: 'channel'; channelId: string }
  /** Someone read a direct message or group up to `seq` (the ✓✓ on my messages). */
  | { type: 'seen'; channelId: string; userId: string; seq: number }
  | { type: 'status' };

/** One line of the Calls tab (GET /chat/calls). */
export type CallHistoryItem = {
  id: string;
  channelId: string;
  media: 'audio' | 'video';
  direction: 'outgoing' | 'incoming';
  outcome: 'completed' | 'missed' | 'declined' | 'cancelled' | 'failed' | 'ringing' | 'ongoing';
  at: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
  peer: { id: string; name: string; avatarUrl?: string | null } | null;
};

/** Someone a staff task can be given to. */
export type TaskPerson = { id: string; name: string; teamLabel?: string | null };
export type NewTask = {
  title: string;
  description: string;
  priority: 'urgent' | 'high' | 'normal' | 'low';
  /** An Indian calendar day, YYYY-MM-DD. */
  dueOn: string | null;
  assigneeIds: string[];
  clientId: string;
};
