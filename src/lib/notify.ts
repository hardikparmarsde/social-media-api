import type { Types } from "mongoose";
import { NotificationModel, type NotificationType } from "../models/social.js";

type Id = Types.ObjectId | string;

/** Tells someone what another user did. Nobody is notified about their own actions. */
export async function notify(n: { recipient: Id; actor: Id; type: NotificationType; post?: Id; comment?: Id }) {
  if (n.recipient.toString() === n.actor.toString()) return;
  await NotificationModel.create(n);
}

/** Takes a notification back when the action is undone, like an unlike or unfollow. */
export async function unnotify(n: { recipient: Id; actor: Id; type: NotificationType; post?: Id }) {
  await NotificationModel.deleteMany({ recipient: n.recipient, actor: n.actor, type: n.type, ...(n.post ? { post: n.post } : {}) });
}
