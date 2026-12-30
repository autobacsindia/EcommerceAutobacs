import { rateLimit } from './core.js';
import { getClientIp } from './clientIp.js';

/*
 * Team-chat calls (routes/chat.js). Mounted after `protect`, so each person has
 * their own bucket; the real client IP (cf-connecting-ip via getClientIp) is
 * the fallback key, never req.ip — behind Cloudflare that is the edge.
 */

// Ringing someone: a person pressing Call a few times is normal; a loop is not.
export const callStartRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many calls started. Please wait a minute.',
  keyGenerator: (req) => `rate_limit:chat-call-start:${req.user?.id || getClientIp(req)}`,
});

// Connection setup and heartbeats. A call sends a few dozen signals while it
// connects (ICE candidates are batched) and a heartbeat every 10 s.
export const callSignalRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  burst: 100,
  message: 'Too many call messages. Please slow down.',
  keyGenerator: (req) => `rate_limit:chat-call-signal:${req.user?.id || getClientIp(req)}`,
});

// A phone ringing on its lock screen (no login yet): it asks every few seconds
// whether the call is still ringing, for 30 s at most. Keyed on the call as well
// as the real client IP, because one office shares one IP.
export const callRingRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many call checks. Please slow down.',
  keyGenerator: (req) => `rate_limit:chat-call-ring:${getClientIp(req)}:${String(req.params?.id || '').slice(0, 24)}`,
});

// Sending, forwarding and editing chat messages. Per person (this runs after
// `protect`): a busy chatter sends a message every few seconds and pastes a
// burst now and then; a script or a stuck client sends far more. The general
// limiter in front of /chat keys on the IP — one office shares one IP — so it
// cannot tell one person flooding from a whole team talking.
export const chatSendRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  burst: 20,
  message: 'You are sending messages too quickly. Please wait a moment.',
  keyGenerator: (req) => `rate_limit:chat-send:${req.user?.id || getClientIp(req)}`,
});

// Replying to a customer on WhatsApp from the sales panel (routes/whatsappChats.js).
// Keyed on the real client IP (cf-connecting-ip, via getClientIp) AND the person, so
// one salesperson's stuck client cannot use up the office's shared IP for the rest.
// A person types a reply every few seconds at most; Waplify allows 100 sends/min per key.
export const whatsappReplyRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  burst: 5,
  message: 'You are sending WhatsApp replies too quickly. Please wait a moment.',
  keyGenerator: (req) => `rate_limit:wa-reply:${getClientIp(req)}:${req.user?.id || '-'}`,
});

// The chat translator (routes/whatsappChats.js): per person and real client IP. A
// salesperson presses Translate a few times a minute; the daily cap in
// services/rexa/translateService.js is the cost guard behind this.
export const whatsappTranslateRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  burst: 10,
  message: 'You are translating too quickly. Please wait a moment.',
  keyGenerator: (req) => `rate_limit:wa-translate:${getClientIp(req)}:${req.user?.id || '-'}`,
});
