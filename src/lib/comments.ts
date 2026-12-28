import type { Types } from "mongoose";
import { PostModel } from "../models/post.js";
import { CommentModel, NotificationModel } from "../models/social.js";

/** Deletes comments on one post together with every reply below them. Returns how many were removed. */
export async function deleteThreads(post: Types.ObjectId, roots: Types.ObjectId[]) {
  // Read who-answers-whom for this post once, then walk the replies in memory: one query, however long the thread.
  const replies = new Map<string, Types.ObjectId[]>();
  for (const c of await CommentModel.find({ post, parent: { $ne: null } }, { parent: 1 }).lean()) {
    const siblings = replies.get(c.parent!.toString());
    if (siblings) siblings.push(c._id);
    else replies.set(c.parent!.toString(), [c._id]);
  }
  const doomed = new Map(roots.map((id) => [id.toString(), id]));
  // A Map also visits what is added while looping, so this reaches replies to replies.
  for (const key of doomed.keys()) for (const id of replies.get(key) ?? []) doomed.set(id.toString(), id);
  const ids = [...doomed.values()];
  // Count what was really removed: a second delete at the same moment removes nothing.
  const { deletedCount } = await CommentModel.deleteMany({ _id: { $in: ids } });
  await NotificationModel.deleteMany({ post, comment: { $in: ids } });
  if (deletedCount) await PostModel.updateOne({ _id: post }, { $inc: { commentCount: -deletedCount } });
  return deletedCount;
}
