import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { authenticatedUserRateLimit, callStartRateLimit, callSignalRateLimit, callRingRateLimit, chatSendRateLimit } from '../middleware/rateLimitMiddleware.js';
import userRepository from '../repositories/userRepository.js';
import {
  validateChannelIdParam,
  validateFilePage,
  validateOrderPick,
  validateMessageIdParam,
  validateEditMessage,
  validateMessagePage,
  validateSendMessage, validateChatUploadTargets,
  validateMarkRead,
  validateCreateSpace,
  validateOpenDm,
  validateThreadPage,
  validateReaction,
  validateCreatePoll,
  validatePollVote,
  validateNotify,
  validateMute,
  validateGroupAdmin, validateHandOver, validateJoinAnswer, validateUpdateSpace,
  validateStar,
  validateStarredPage,
  validateMentionsPage,
  validateThreadsPage,
  validateTyping,
  validateForward,
  validatePin,
  validateStatus,
  validateMeet,
  validateStartCall,
  validateCallIdParam,
  validateCallDevice,
  validateCallHistory,
  validateCallSignal,
} from '../validators/chat.validator.js';
import {
  startCall,
  answerCall,
  declineCall,
  declineByRingKey,
  ringState,
  hangUpCall,
  relaySignal,
  heartbeatCall,
  myLiveCall,
  listMyCalls,
} from '../services/chatCallService.js';
import {
  listChannels,
  listFiles,
  readChatFile,
  listSpaceMembers,
  addSpaceMembers,
  removeSpaceMember,
  listMessages,
  getThread,
  searchMessages,
  listRecentOrders,
  listPeople,
  sendMessage, chatUploadTargets,
  markChannelRead,
  seenBy,
  deleteMessage,
  editMessage,
  reactToMessage,
  createPoll,
  votePoll,
  setChannelNotify,
  muteChannel,
  hideMessage,
  leaveSpace,
  updateSpace,
  setGroupAdmin,
  setModerator,
  handOverGroup,
  listDeletedGroups,
  restoreGroup,
  setSpacePhoto,
  markUnreadFrom,
  starMessage,
  listStarred,
  listMentions,
  listThreads,
  announceTyping,
  forwardMessage,
  pinMessage,
  listPins,
  listOnline,
  setMyStatus,
  clearMyStatus,
  setMeetLink,
  createSpace,
  deleteSpace,
  openConversation,
  canAccess,
  canCreateSpace,
  isChatUser,
} from '../services/chatService.js';
import { answerJoin, joinGroup, listCompanyGroups, withdrawJoin } from '../services/chatGroupJoin.js';
import { groupHistory } from '../services/chatGroupHistory.js';
import auditLogger from '../services/auditLogger.js';
import { hasLeftWork, LEFT_MESSAGE, noteOutsideLook } from '../services/chatAdminAccess.js';
import { onChatEvent } from '../services/chatEvents.js';
import { workEventFor } from '../services/liveWork.js';
import { FEATURE_EVENT } from '../config/featureFlags.js';
import { whatsappEventFor } from '../services/rexa/liveChats.js';
import { canSeeChats } from '../services/rexa/chatPanelService.js';
import { markOnline, markOffline } from '../services/chatPresence.js';
import { uploadChatFiles, uploadAnyChatFiles, handleChatUploadError } from '../services/chatAttachmentService.js';
import { attachmentSizeGuard } from '../middleware/uploadMiddleware.js';
import { getDevicePause, registerDevice, setDevicePause, unregisterDevice } from '../services/chatPhonePush.js';

/**
 * Team chat API (/api/v1/chat) — admins and active staff only. Customers get 403
 * from staffOrAdmin before any handler runs; per-channel access is enforced in
 * chatService on every call.
 */
const router = express.Router();

/** Who changed a group, what and when — ids and setting names only, never message text or typed words. */
const auditGroup = (req, change, id, details = {}, action = 'UPDATE') =>
  void auditLogger.logAction(req, action, 'ChatGroup', id, { change, ...details });

// ── live stream ──────────────────────────────────────────────────────────────

const HEARTBEAT_MS = parseInt(process.env.CHAT_HEARTBEAT_MS, 10) || 25000;
const MAX_STREAMS = parseInt(process.env.CHAT_MAX_STREAMS, 10) || 200;
let openStreams = 0;

/** Someone past their last working day: chat is closed, except to unregister their phone when they sign out. */
const stillWorksHere = asyncHandler(async (req, res, next) => {
  if (req.method === 'DELETE' && req.path === '/push-token') return next();
  if (await hasLeftWork(req.user)) return res.status(403).json({ success: false, message: LEFT_MESSAGE });
  return next();
});

// GET /chat/stream — Server-Sent Events. No rate limiter: one long request per tab.
router.get('/stream', protect, staffOrAdmin, stillWorksHere, (req, res) => {
  if (openStreams >= MAX_STREAMS) {
    return res.status(503).json({ success: false, message: 'Chat is busy, retrying shortly', retryAfter: 30 });
  }
  openStreams++;

  // writeHead() drops headers set by cors(), so repeat the credentialed CORS pair.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(req.headers.origin
      ? { 'Access-Control-Allow-Origin': req.headers.origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }
      : {}),
  });

  let user = req.user;
  let closed = false;
  markOnline(user._id); // "has chat open" — only used to decide on mention emails
  const send = (payload) => { if (!closed) res.write(`data: ${JSON.stringify(payload)}\n\n`); };
  send({ type: 'connected', timestamp: Date.now() });

  const unsubscribe = onChatEvent((event) => {
    if (event?.route) {
      if (canAccess(user, event.route)) {
        const { route: _route, ...rest } = event; // never leak member lists to clients
        send({ ...rest, timestamp: Date.now() });
      }
      return;
    }
    // "A feature switch changed": to every open tab, which refetches its switches.
    if (event?.type === FEATURE_EVENT) { send({ type: FEATURE_EVENT, app: event.app, version: event.version, timestamp: Date.now() }); return; }
    // "New work for you": only to the people it names (services/liveWork.js).
    const work = workEventFor(user._id, event);
    if (work) { send({ ...work, timestamp: Date.now() }); return; }
    // "This WhatsApp / Instagram chat changed": only to people who may see those chats.
    const wa = whatsappEventFor(event, canSeeChats(user));
    if (wa) send({ ...wa, timestamp: Date.now() });
  });

  // Heartbeat doubles as a re-check: someone removed from staff mid-session stops
  // receiving messages within one beat, not when they next reload.
  const beat = setInterval(async () => {
    try {
      const fresh = await userRepository.findChatPrincipal(user._id);
      // Removed from staff, past their last day, or signed out everywhere (sessionVersion bumped): end the stream.
      if (!isChatUser(fresh) || (fresh.sessionVersion ?? 0) !== (req.user.sessionVersion ?? 0) || (await hasLeftWork(fresh))) {
        cleanup(); res.end(); return;
      }
      user = fresh;
      markOnline(user._id); // refresh the presence TTL
      send({ type: 'heartbeat', timestamp: Date.now() });
    } catch { /* transient DB hiccup — keep the stream, try again next beat */ }
  }, HEARTBEAT_MS);

  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(beat);
    unsubscribe();
    markOffline(user._id);
    openStreams--;
  }
  req.on('close', cleanup);
});

// ── REST ─────────────────────────────────────────────────────────────────────

// A ringing phone, before the app is open or signed in: the ring key from the call's
// own push (`Authorization: Bearer <key>`) stands in for a login, for that call only.
const ringKeyOf = (req) => /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];

// POST /chat/calls/:id/ring/state — is this call still ringing for me?
router.post('/calls/:id/ring/state', callRingRateLimit, validateCallIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await ringState(req.params.id, ringKeyOf(req))) });
}));

// POST /chat/calls/:id/ring/decline — "Decline" on the lock screen
router.post('/calls/:id/ring/decline', callRingRateLimit, validateCallIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await declineByRingKey(req.params.id, ringKeyOf(req))) });
}));

router.use(authenticatedUserRateLimit, protect, staffOrAdmin, stillWorksHere);

// GET /chat/me — what this person may do in chat
// PUT /chat/push-token { token, platform, callRing? } — this RV Chats phone's Expo token (every launch)
router.put('/push-token', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await registerDevice(req.user, req.body || {})) });
}));

// PUT /chat/push-token/pause { token, until|null } — "Pause notifications" on this phone (calls still ring)
// GET /chat/push-token/pause?token= — is this phone paused, and until when
router.put('/push-token/pause', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setDevicePause(req.user, req.body || {})) });
}));
router.get('/push-token/pause', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getDevicePause(req.user, req.query.token)) });
}));

// DELETE /chat/push-token { token } — on sign-out, so a shared phone stops showing your chats
router.delete('/push-token', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await unregisterDevice(req.user, req.body?.token)) });
}));

router.get('/me', asyncHandler(async (req, res) => {
  res.json({ success: true, canCreateSpace: canCreateSpace(req.user), userId: String(req.user._id) });
}));

// GET /chat/people — everyone who can chat (for DMs / mentions)
router.get('/people', asyncHandler(async (req, res) => {
  res.json({ success: true, people: await listPeople() });
}));

// GET /chat/presence — who has team chat open right now
router.get('/presence', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listOnline()) });
}));

// PUT /chat/status { text, until? } — set my status; DELETE clears it
router.put('/status', validateStatus, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setMyStatus(req.user, req.body)) });
}));
router.delete('/status', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await clearMyStatus(req.user)) });
}));

// GET /chat/channels — spaces and DMs visible to me, with unread counts
router.get('/channels', asyncHandler(async (req, res) => {
  res.json({ success: true, channels: await listChannels(req.user) });
}));

// POST /chat/channels { name, description?, memberIds?, whoJoins? } — admins & team heads
router.post('/channels', validateCreateSpace, validateRequest, asyncHandler(async (req, res) => {
  const channel = await createSpace(req.user, req.body);
  auditGroup(req, 'created', channel.id, {}, 'CREATE');
  res.status(201).json({ success: true, channel });
}));

// DELETE /chat/channels/:id — delete (archive) a custom group. A group admin or the company admin.
router.delete('/channels/:id', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await deleteSpace(req.user, req.params.id);
  auditGroup(req, 'deleted', req.params.id, {}, 'DELETE');
  res.json({ success: true, ...result });
}));

// GET /chat/groups/deleted, POST /chat/groups/:id/restore — bring a deleted group back. Company admin only.
// GET /chat/channels/:id/history?before= — who changed this group's people and settings, for whoever runs it
router.get('/channels/:id/history', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await groupHistory(req.user, req.params.id, req.query)) });
}));

// ── company groups: find one, join it (or ask to), answer a request ──
router.get('/groups/company', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listCompanyGroups(req.user)) });
}));
router.post('/channels/:id/join', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { joined, asked, ...result } = await joinGroup(req.user, req.params.id);
  if (joined || asked) auditGroup(req, joined ? 'joined' : 'asked_to_join', req.params.id);
  res.json({ success: true, ...result });
}));
router.delete('/channels/:id/join', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await withdrawJoin(req.user, req.params.id)) });
}));
router.put('/channels/:id/requests/:userId', validateJoinAnswer, validateRequest, asyncHandler(async (req, res) => {
  const result = await answerJoin(req.user, req.params.id, req.params.userId, req.body.accept);
  auditGroup(req, req.body.accept ? 'request_accepted' : 'request_declined', req.params.id, { userId: req.params.userId });
  res.json({ success: true, ...result });
}));

router.get('/groups/deleted', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listDeletedGroups(req.user)) });
}));
router.post('/groups/:id/restore', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await restoreGroup(req.user, req.params.id);
  auditGroup(req, 'restored', req.params.id);
  res.json({ success: true, ...result });
}));

// PUT /chat/channels/:id/admins/:userId { on? } — make a member a group admin, or step them down
router.put('/channels/:id/admins/:userId', validateGroupAdmin, validateRequest, asyncHandler(async (req, res) => {
  const result = await setGroupAdmin(req.user, req.params.id, req.params.userId, { on: req.body.on });
  auditGroup(req, req.body.on === false ? 'admin_removed' : 'admin_added', req.params.id, { userId: req.params.userId });
  res.json({ success: true, ...result });
}));
// PUT /chat/channels/:id/moderators/:userId { on? } — let a member add and remove people, or stop
router.put('/channels/:id/moderators/:userId', validateGroupAdmin, validateRequest, asyncHandler(async (req, res) => {
  const result = await setModerator(req.user, req.params.id, req.params.userId, { on: req.body.on });
  auditGroup(req, req.body.on === false ? 'moderator_removed' : 'moderator_added', req.params.id, { userId: req.params.userId });
  res.json({ success: true, ...result });
}));
// POST /chat/channels/:id/handover { userId } — they become a group admin, I stop being one
router.post('/channels/:id/handover', validateHandOver, validateRequest, asyncHandler(async (req, res) => {
  const result = await handOverGroup(req.user, req.params.id, req.body.userId);
  auditGroup(req, 'handed_over', req.params.id, { userId: req.body.userId });
  res.json({ success: true, ...result });
}));

// PATCH /chat/channels/:id { name?, description?, whoPosts?, whoEdits? } — change a custom group
router.patch('/channels/:id', validateUpdateSpace, validateRequest, asyncHandler(async (req, res) => {
  const result = await updateSpace(req.user, req.params.id, req.body);
  auditGroup(req, 'settings', req.params.id, {
    fields: ['name', 'description', 'whoPosts', 'whoEdits', 'whoJoins'].filter((f) => req.body[f] !== undefined),
    ...(req.body.whoPosts && { whoPosts: req.body.whoPosts }), ...(req.body.whoEdits && { whoEdits: req.body.whoEdits }),
    ...(req.body.whoJoins && { whoJoins: req.body.whoJoins }),
  });
  res.json({ success: true, ...result });
}));
// POST /chat/channels/:id/photo (multipart, one photo in `files`) — the group's photo; DELETE removes it
router.post('/channels/:id/photo', chatSendRateLimit, attachmentSizeGuard, uploadChatFiles, handleChatUploadError,
  validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
    if (req.files?.length !== 1) return res.status(400).json({ success: false, message: 'Choose one photo' });
    const result = await setSpacePhoto(req.user, req.params.id, req.files[0]);
    auditGroup(req, 'photo_changed', req.params.id);
    res.json({ success: true, ...result });
  }));
router.delete('/channels/:id/photo', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await setSpacePhoto(req.user, req.params.id, null);
  auditGroup(req, 'photo_removed', req.params.id);
  res.json({ success: true, ...result });
}));
// POST /chat/channels/:id/leave — leave a custom group
router.post('/channels/:id/leave', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await leaveSpace(req.user, req.params.id);
  auditGroup(req, 'left', req.params.id);
  res.json({ success: true, ...result });
}));

// Custom groups: GET members (anyone in it), POST { userIds } to add, DELETE /:userId to remove
// (the company admin, a group admin, or a team head in it).
router.get('/channels/:id/members', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listSpaceMembers(req.user, req.params.id)) });
}));
router.post('/channels/:id/members', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await addSpaceMembers(req.user, req.params.id, req.body?.userIds);
  auditGroup(req, 'members_added', req.params.id, { userIds: req.body.userIds.slice(0, 200).map(String) });
  res.json({ success: true, ...result });
}));
router.delete('/channels/:id/members/:userId', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const result = await removeSpaceMember(req.user, req.params.id, req.params.userId);
  auditGroup(req, 'member_removed', req.params.id, { userId: req.params.userId });
  res.json({ success: true, ...result });
}));

// POST /chat/dm { userId } or { userIds: [..] } — open (or reuse) a direct message or a group conversation
router.post('/dm', validateOpenDm, validateRequest, asyncHandler(async (req, res) => {
  const channel = await openConversation(req.user, { userId: req.body.userId, userIds: req.body.userIds });
  res.json({ success: true, channel });
}));

/*
  GET /chat/search?q=&channelId=&before=&limit=&from=&since=&until=&files=

  Above the per-channel routes because it spans channels: the service resolves
  which ones the caller may see, so there is no channel id in the path to check
  here. Same auth as everything else on this router (staff only).
*/
router.get('/search', asyncHandler(async (req, res) => {
  const page = await searchMessages(req.user, req.query);
  res.json({ success: true, ...page });
}));

// GET /chat/starred?before=&limit= — my starred messages, newest first
router.get('/starred', validateStarredPage, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listStarred(req.user, req.query)) });
}));

// GET /chat/mentions?before=&limit= — messages that @mention me, my team or @all, newest first
router.get('/mentions', validateMentionsPage, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listMentions(req.user, req.query)) });
}));

// GET /chat/threads?before=&limit= — threads I started or replied to, newest activity first, with my unread
router.get('/threads', validateThreadsPage, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listThreads(req.user, req.query)) });
}));

// POST /chat/channels/:id/typing { threadRoot? } — "I am typing"; throttled server-side, nothing stored
router.post('/channels/:id/typing', validateTyping, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await announceTyping(req.user, req.params.id, { threadRoot: req.body.threadRoot })) });
}));

// PUT /chat/messages/:id/star { on? } — star (default) or un-star a message, for me
router.put('/messages/:id/star', validateStar, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await starMessage(req.user, req.params.id, { on: req.body.on })) });
}));

// PUT /chat/channels/:id/meet { url | null } — the conversation's standing Google Meet link
router.put('/channels/:id/meet', validateMeet, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setMeetLink(req.user, req.params.id, req.body.url)) });
}));

// GET /chat/channels/:id/pins — the conversation's pinned messages
router.get('/channels/:id/pins', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listPins(req.user, req.params.id)) });
}));

// PUT /chat/messages/:id/pin { on? } — pin (default) or unpin, for everyone in the conversation
router.put('/messages/:id/pin', validatePin, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pinMessage(req.user, req.params.id, { on: req.body.on })) });
}));

// GET /chat/channels/:id/messages?before=&after=&limit=
router.get('/channels/:id/messages', validateChannelIdParam, validateMessagePage, validateRequest,
  asyncHandler(async (req, res) => {
    const page = await listMessages(req.user, req.params.id, req.query);
    void noteOutsideLook(req, req.params.id);
    res.json({ success: true, ...page });
  }));

/**
 * Multipart fields arrive as strings, so arrays come over as JSON text. Accept
 * either shape and hand the service real arrays; anything unparseable is simply
 * dropped (the service re-validates every id anyway).
 */
const asArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
};

// POST /chat/channels/:id/uploads { files: [{ name, type, size }] } — one presigned PUT per
// file; the website uploads straight to storage, then sends the keys as `uploads` below.
router.post('/channels/:id/uploads', chatSendRateLimit, validateChatUploadTargets, validateRequest,
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...(await chatUploadTargets(req.user, req.params.id, req.body)) });
  }));

// POST /chat/channels/:id/messages — JSON (files as `uploads` keys), or multipart when files are attached.
// multer ignores non-multipart bodies, so one route serves both.
router.post('/channels/:id/messages',
  // Per-person limit first, before any upload is read.
  chatSendRateLimit,
  attachmentSizeGuard, uploadAnyChatFiles, handleChatUploadError,
  validateChannelIdParam, validateSendMessage, validateRequest,
  asyncHandler(async (req, res) => {
    const { message, duplicate, thread } = await sendMessage(req.user, req.params.id, {
      text: req.body.text ?? '',
      clientId: req.body.clientId,
      mentions: asArray(req.body.mentions),
      mentionTeams: asArray(req.body.mentionTeams),
      // JSON sends a boolean; multipart (with files) sends the string 'true'.
      mentionAll: req.body.mentionAll === true || req.body.mentionAll === 'true',
      orderIds: asArray(req.body.orderIds),
      files: req.files,
      uploads: Array.isArray(req.body.uploads) ? req.body.uploads : [],
      threadRoot: req.body.threadRoot || null,
      quoteId: req.body.quoteId || null,
    });
    // `thread`: the reply's root as it now stands, so the sender's timeline moves it too.
    res.status(duplicate ? 200 : 201).json({ success: true, message, thread: thread ?? null });
  }));

// POST /chat/channels/:id/polls { question, options[], multiple?, clientId? } — send a poll
router.post('/channels/:id/polls', chatSendRateLimit, validateCreatePoll, validateRequest,
  asyncHandler(async (req, res) => {
    const { message, duplicate } = await createPoll(req.user, req.params.id, req.body);
    res.status(duplicate ? 200 : 201).json({ success: true, message });
  }));

// PUT /chat/messages/:id/vote { optionIds: [] } — set your vote (empty list = take it back)
router.put('/messages/:id/vote', validatePollVote, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await votePoll(req.user, req.params.id, { optionIds: req.body.optionIds })) });
}));

// GET /chat/messages/:id/thread?after=&limit= — a thread: its root and replies
router.get('/messages/:id/thread', validateThreadPage, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getThread(req.user, req.params.id, req.query)) });
}));

// GET /chat/channels/:id/files — everything shared in this channel
router.get('/channels/:id/files', validateChannelIdParam, validateFilePage, validateRequest,
  asyncHandler(async (req, res) => {
    const page = await listFiles(req.user, req.params.id, req.query);
    void noteOutsideLook(req, req.params.id);
    res.json({ success: true, ...page });
  }));

// GET /chat/channels/:id/files/:name — a shared file's bytes, for people in the channel
router.get('/channels/:id/files/:name', validateChannelIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { buffer, mime, inline, redirect } = await readChatFile(req.user, req.params.id, req.params.name, {
    download: req.query.download === '1',
  });
  if (redirect) {
    // A fresh signed link each time; never cached, as it is a short-lived credential.
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, redirect);
  }
  res.set({
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${String(req.params.name).replace(/^\d+-[a-z0-9]+-/, '').replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
    // A download can never act as a page of ours, even if a browser ignored the header above.
    ...(inline ? {} : { 'Content-Security-Policy': "default-src 'none'; sandbox" }),
    // The bytes never change; private so no shared cache keeps them.
    'Cache-Control': 'private, max-age=86400',
  });
  res.send(buffer);
}));

// GET /chat/orders/recent?q= — the order picker (recent orders, bounded)
router.get('/orders/recent', validateOrderPick, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, orders: await listRecentOrders(req.query.q) });
}));

// POST /chat/channels/:id/read { seq, part? } — part: 'chat' | 'updates' | 'all' (default)
router.post('/channels/:id/read', validateChannelIdParam, validateMarkRead, validateRequest,
  asyncHandler(async (req, res) => {
    res.json({ success: true, ...(await markChannelRead(req.user, req.params.id, req.body.seq, req.body.part)) });
  }));

// PUT /chat/channels/:id/notify { notify: 'all' | 'mentions' | 'off' } — my notification setting here
router.put('/channels/:id/notify', validateNotify, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setChannelNotify(req.user, req.params.id, req.body.notify)) });
}));

// PUT /chat/channels/:id/mute { until: ISO time | null } — quiet for me until then
router.put('/channels/:id/mute', validateMute, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await muteChannel(req.user, req.params.id, req.body.until)) });
}));

// PUT /chat/messages/:id/hide { on? } — "delete for me" (default) or bring it back; nobody else is affected
router.put('/messages/:id/hide', validateStar, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await hideMessage(req.user, req.params.id, { on: req.body.on })) });
}));

// GET /chat/messages/:id/seen — who has read this message, and who not yet ("Seen by")
router.get('/messages/:id/seen', validateMessageIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await seenBy(req.user, req.params.id)) });
}));

// POST /chat/messages/:id/unread — mark this message (and what follows it in its tab) unread, for me
router.post('/messages/:id/unread', validateMessageIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await markUnreadFrom(req.user, req.params.id)) });
}));

// POST /chat/messages/:id/forward { channelId, clientId? } — forward a copy into a conversation I am in
router.post('/messages/:id/forward', chatSendRateLimit, validateForward, validateRequest, asyncHandler(async (req, res) => {
  const { message, duplicate } = await forwardMessage(req.user, req.params.id, req.body);
  res.status(duplicate ? 200 : 201).json({ success: true, message });
}));

// PATCH /chat/messages/:id { text } — edit your own message, within 15 minutes
router.patch('/messages/:id', chatSendRateLimit, validateEditMessage, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await editMessage(req.user, req.params.id, { text: req.body.text })) });
}));

// POST /chat/messages/:id/reactions { emoji, on? } — put your emoji on (on: true, default) or take it off
router.post('/messages/:id/reactions', validateReaction, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reactToMessage(req.user, req.params.id, { emoji: req.body.emoji, on: req.body.on })) });
}));

// DELETE /chat/messages/:id — delete your own message, within 30 minutes. Whoever runs
// the group may delete anyone's, at any time; that goes in the group's change history.
// Soft: admins still see it (see chatService, "editing and deleting").
router.delete('/messages/:id', validateMessageIdParam, validateRequest, asyncHandler(async (req, res) => {
  const { removed, ...result } = await deleteMessage(req.user, req.params.id);
  if (removed) auditGroup(req, 'message_removed', removed.channelId, { userId: removed.userId }, 'DELETE');
  res.json({ success: true, ...result });
}));

// ── calls (one-to-one chats only; see services/chatCallService.js) ──────────

// GET /chat/calls/live — my ringing or ongoing call, to pick up after a reload
router.get('/calls/live', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await myLiveCall(req.user)) });
}));

// GET /chat/calls?before=<callId>&limit= — my call history, newest first (the phone's Calls tab)
router.get('/calls', validateCallHistory, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listMyCalls(req.user, { before: req.query.before || null, limit: req.query.limit })) });
}));

// POST /chat/channels/:id/calls { media, deviceId } — ring the other person
router.post('/channels/:id/calls', callStartRateLimit, validateStartCall, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await startCall(req.user, req.params.id, req.body)) });
}));

router.post('/calls/:id/answer', callSignalRateLimit, validateCallDevice, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await answerCall(req.user, req.params.id, req.body)) });
}));

router.post('/calls/:id/decline', callSignalRateLimit, validateCallIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await declineCall(req.user, req.params.id)) });
}));

router.post('/calls/:id/hangup', callSignalRateLimit, validateCallIdParam, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await hangUpCall(req.user, req.params.id)) });
}));

router.post('/calls/:id/signal', callSignalRateLimit, validateCallSignal, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await relaySignal(req.user, req.params.id, req.body)) });
}));

router.post('/calls/:id/heartbeat', callSignalRateLimit, validateCallDevice, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await heartbeatCall(req.user, req.params.id, req.body)) });
}));

export default router;
