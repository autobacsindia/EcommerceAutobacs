/**
 * The text a staff member reads for a customer message that is not plain text:
 * a shared location, a contact card, a button or list tap (owner 2026-12-17: they all
 * showed as "Photo, voice note or file").
 *
 * Waplify's exact shapes for these are not documented to us, so this reads the
 * WhatsApp Cloud API field names wherever they appear (on `content` or on the message
 * itself) and returns '' when nothing is recognised. The panel then labels the message
 * by its type. An unrecognised shape is logged by its type and FIELD NAMES only, never
 * values, so the next shape can be added without logging customer data.
 */

const MAX = 1000;
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const num = (v) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function location(src) {
  const loc = obj(src?.location) || src;
  const lat = num(loc?.latitude ?? loc?.lat);
  const lng = num(loc?.longitude ?? loc?.lng ?? loc?.long);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return '';
  const place = [str(loc.name), str(loc.address)].filter(Boolean).join(', ');
  return `📍 Shared a location${place ? `: ${place}` : ''}\nhttps://maps.google.com/?q=${lat},${lng}`;
}

function contacts(src) {
  const list = Array.isArray(src?.contacts) ? src.contacts : Array.isArray(src) ? src : null;
  if (!list?.length) return '';
  const lines = list.slice(0, 5).map((c) => {
    const name = str(c?.name?.formatted_name) || str(c?.name?.first_name) || str(c?.name);
    const phones = (Array.isArray(c?.phones) ? c.phones : []).map((p) => str(p?.phone) || str(p?.wa_id)).filter(Boolean);
    return [name, ...phones].filter(Boolean).join(', ');
  }).filter(Boolean);
  return lines.length ? `👤 Shared a contact: ${lines.join('; ')}` : '';
}

function tap(src) {
  const i = obj(src?.interactive) || src;
  const title = str(i?.button_reply?.title) || str(i?.list_reply?.title)
    || str(obj(src?.button)?.text) || str(i?.title) || str(i?.text) || str(src?.button_text);
  return title ? `Tapped: ${title}` : '';
}

/**
 * @param {object} msg Waplify's `message` object from a message.received webhook.
 * @returns {string} what to store as the message text ('' when nothing readable).
 */
export function inboundText(msg) {
  if (typeof msg?.content === 'string') return msg.content;
  const type = str(msg?.message_type).toLowerCase();
  const sources = [obj(msg?.content), msg?.content, msg].filter(Boolean);
  const readers = type === 'location' ? [location]
    : type === 'contacts' || type === 'contact' ? [contacts]
      : type === 'button' || type === 'interactive' ? [tap]
        : [location, contacts, tap];
  for (const src of sources) {
    for (const read of readers) {
      const text = read(src);
      if (text) return text.slice(0, MAX);
    }
  }
  const media = typeof msg?.media_url === 'string' && msg.media_url;
  if (!media && type && type !== 'text' && type !== 'reaction') {
    const keys = Object.keys(obj(msg?.content) || {}).concat(Object.keys(msg || {})).slice(0, 30).join(',');
    console.log(`[SalesChat] A customer message of type "${type.slice(0, 20)}" had no readable text (fields: ${keys})`);
  }
  return '';
}

export default { inboundText };
