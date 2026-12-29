import type { Types } from "mongoose";
import { NotificationModel, type NotificationType } from "../models/social.js";

type Id = Types.ObjectId | string;

/** Tells someone what another user did. Nobody is notified about their own actions. */
export async function notify(n: { recipient: Id; actor: Id; type: NotificationType; post?: Id; comment?: Id }) {
  if (n.recipient.toString() === n.actor.toString()) return;
  await NotificationModel.create(n);
}

/**
 * Tells someone about a like or follow, which can be undone at any moment. The notification gets the id of
 * the like or follow itself, so undoing that one removes this notification and never a newer one.
 */
export async function notifyUndoable(cause: Types.ObjectId, stillThere: () => PromiseLike<unknown>, n: Parameters<typeof notify>[0] & { type: "like" | "follow" }) {
  if (n.recipient.toString() === n.actor.toString()) return;
  await NotificationModel.create({ ...n, _id: cause });
  // An undo that finished before the line above found nothing to remove, so look again.
  if (!(await stillThere())) await NotificationModel.deleteOne({ _id: cause });
}

/** Takes a notification back when the action is undone. `before` is a moment when the like or follow still existed. */
export async function unnotify(cause: Types.ObjectId, before: Date, n: { recipient: Id; actor: Id; type: "like" | "follow"; post?: Id }) {
  // The second part finds notifications saved before they shared the id of their cause.
  await NotificationModel.deleteMany({ $or: [{ _id: cause }, { ...n, createdAt: { $lt: before } }] });
}
