/** Tells every admin that a Google account needs them. Once per connection and day, never thrown. */
import userRepository from '../../repositories/userRepository.js';
import { GOOGLE_SERVICES } from '../../config/googleConnections.js';
import { formatIsoDateIST } from '../../utils/datetime.js';
import pushService from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';

async function tellAdmins(c, title, text, what) {
  try {
    const admins = await userRepository.findAdmins();
    const key = `google:${c._id}:${c.gen}:${what}`.slice(0, 120);
    const { written } = await notifyWorkspace(admins.map((a) => ({ user: a._id, key, kind: 'google_connection', title, text })));
    if (written) await pushService.sendToUsers(admins.map((a) => ({ userId: a._id, url: '/admin/google-accounts' })), { title, body: text, tag: key });
  } catch (err) {
    console.error('[google] admins not told about a connection problem:', err.message);
  }
}

const nameOf = (c) => `${GOOGLE_SERVICES[c.service].label} for ${c.account}`;

export const alertBroken = (c) => tellAdmins(c, 'A Google account needs connecting again', `${nameOf(c)} stopped working. Open Admin → Google accounts and press Connect again.`, 'broken');
export const alertStale = (c) => tellAdmins(c, 'A Google account is not answering', `${nameOf(c)} has not answered for a day. Open Admin → Google accounts to check it.`, `stale:${formatIsoDateIST(new Date())}`);
