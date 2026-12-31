import mongoose from 'mongoose';

/**
 * Team chat channel — a "space" (#company, #sales, custom) or a direct message.
 *
 * Internal only: customers never reach any chat route (staffOrAdmin gate), and
 * who may read a channel is decided by `audience`, never by the client:
 *   - 'all'     every admin and active staff member (#company)
 *   - 'team'    admins + active staff of `team` (#sales, #accounts, …)
 *   - 'members' admins + the explicit `members` list (custom spaces)
 *   - 'teams'   admins + active staff of either team in `teams` — the private
 *               conversation between two teams (e.g. Procurement ↔ Accounts).
 *               A third team never sees it; the whole of both teams does.
 * Direct messages are kind 'dm' with audience 'members' and are the one place
 * admins are NOT implicitly present — a DM is only ever its two participants.
 *
 * Team spaces derive membership from the user's `staff.team` at read time, so a
 * new hire sees their team's space the moment their invite is accepted and a
 * deactivated member loses it the moment they are removed — no membership list
 * to keep in sync. The company admin can still adjust one: `members` then holds
 * the extra people they added, `removed` the team's people they took out. Both
 * are applied on top of the team at read time, so nothing can undo them.
 */
const ChatChannelSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['space', 'dm'], required: true },
    // Stable identity for system spaces ('company', 'team:sales') and DMs
    // ('dm:<idA>:<idB>', ids sorted). Unique, so concurrent get-or-create calls
    // converge on one document. Custom spaces have no key.
    key: { type: String, default: undefined },
    name: { type: String, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 1000, default: '' }, // = chatService SPACE_DESCRIPTION_MAX
    audience: { type: String, enum: ['all', 'team', 'members', 'teams'], required: true },
    team: { type: String, default: null },
    // audience 'teams' only: the two teams, sorted (matches the 'pair:<a>:<b>' key).
    teams: { type: [String], default: undefined },
    // Custom groups: the group's photo, stored as a chat file of this channel (so
    // only people who can read the channel can load it).
    photo: {
      type: new mongoose.Schema({ url: String, publicId: String, provider: String }, { _id: false }),
      default: undefined,
    },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Automatic spaces only: people of the team(s) whom the admin took out (see above).
    removed: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    // Automatic spaces only: the name / description the admin gave it. Absent = the
    // automatic one. `name` and `key` stay as they are: automatic posts go by the key.
    customName: { type: String, trim: true, maxlength: 60, default: undefined },
    customDescription: { type: String, trim: true, maxlength: 1000, default: undefined },
    /*
      Who runs the group (always people who are in it). An automatic space has none
      until the admin picks some. Absent on custom
      groups made before this field — their creator runs them (chatService.groupAdminsOf).
    */
    groupAdmins: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    // Custom groups: people who look after its members (add, take out) but not its settings.
    moderators: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    // Custom groups: who may write messages, and who may change the name, description and photo.
    whoPosts: { type: String, enum: ['everyone', 'admins'], default: undefined }, // absent = everyone
    whoEdits: { type: String, enum: ['everyone', 'admins'], default: undefined }, // absent = admins
    // Who else may find this group in the company list and get in. Absent = 'invite':
    // it is private, not listed, and people are only ever added. 'ask' = listed, and
    // someone who looks after its members lets them in. 'open' = listed, anyone joins.
    whoJoins: { type: String, enum: ['invite', 'ask', 'open'], default: undefined },
    // 'ask' only: who is waiting to be let in.
    joinRequests: {
      type: [new mongoose.Schema({ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, at: { type: Date, required: true } }, { _id: false })],
      default: undefined,
    },
    system: { type: Boolean, default: false }, // created by the app, cannot be archived
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // A standing Google Meet link for this conversation ("📞 Call" posts it).
    // Only a meet.google.com meeting link is accepted (chatService.MEET_URL).
    meetUrl: { type: String, default: undefined, maxlength: 120 },
    archived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Per-channel message counter. Messages take their `seq` from an atomic $inc
    // here, which gives gap-free ordering, cheap cursors and unread = last - read.
    lastMessageSeq: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: null },
    /*
      The newest message, as the "Home" list shows it ("Ravi: order shipped").
      Written in the same update that takes the seq (chatRepository.nextSeq), so
      it can never disagree with lastMessageSeq. Lives on the channel, so it only
      ever reaches people who can read the channel — a DM's words never leave it.
      An edit rewrites `text`; a delete blanks it and sets `deleted`, so the
      deleted words do not live on here. Unset on channels with no message since
      the field was added.
    */
    lastPreview: {
      type: new mongoose.Schema(
        {
          message: { type: mongoose.Schema.Types.ObjectId, required: true },
          sender: { type: mongoose.Schema.Types.ObjectId, default: null }, // null for system posts
          by: { type: String, default: '', maxlength: 80 },
          text: { type: String, default: '', maxlength: 200 },
          deleted: { type: Boolean, default: undefined },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

ChatChannelSchema.index(
  { key: 1 },
  { unique: true, partialFilterExpression: { key: { $type: 'string' } } }
);
ChatChannelSchema.index({ members: 1 });
ChatChannelSchema.index({ audience: 1, team: 1 });

export default mongoose.models.ChatChannel || mongoose.model('ChatChannel', ChatChannelSchema);
