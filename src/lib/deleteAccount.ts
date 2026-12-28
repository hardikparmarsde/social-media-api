import type { Types } from "mongoose";
import { PostModel } from "../models/post.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../models/social.js";
import { canWrite, UserModel } from "../models/user.js";
import { deleteThreads } from "./comments.js";
import { HttpError } from "./errors.js";
import type { ImageStore } from "./uploads.js";

const BATCH = 500;
/** Smaller, because each post can have a photo to remove from the image host. */
const POST_BATCH = 20;

/**
 * Removes an account and everything in it. The user row goes last: if a step fails, the account still
 * exists and deleting it again carries on where this stopped.
 */
export async function deleteAccount(id: Types.ObjectId, images: ImageStore) {
  // From here on the account can't add anything, so nothing new appears behind the clean-up.
  const user = await UserModel.findOneAndUpdate({ _id: id, ...canWrite() }, { deletingAt: new Date() });
  if (!user) throw new HttpError(409, "This account is already being deleted");
  try {
    await deletePosts(id, images);
    await deleteComments(id);
    await deleteLikes(id);
    await deleteFollows(id);
    await NotificationModel.deleteMany({ $or: [{ recipient: id }, { actor: id }] });
    if (user.avatarUrl) await images.remove(user.avatarUrl);
    await UserModel.deleteOne({ _id: id });
  } catch (err) {
    await UserModel.updateOne({ _id: id }, { deletingAt: null });
    throw err;
  }
}

async function deletePosts(author: Types.ObjectId, images: ImageStore) {
  for (;;) {
    const rows = await PostModel.find({ author }, { imageUrl: 1 }).limit(POST_BATCH).lean();
    if (!rows.length) return;
    // Photos first: once the post is gone, nothing remembers where its photo was.
    await Promise.all(rows.map((p) => p.imageUrl && images.remove(p.imageUrl)));
    const post = { $in: rows.map((p) => p._id) };
    await Promise.all([LikeModel.deleteMany({ post }), CommentModel.deleteMany({ post }), NotificationModel.deleteMany({ post })]);
    await PostModel.deleteMany({ _id: post });
  }
}

/** Replies from other people go too, as they do when a single comment is deleted. */
async function deleteComments(author: Types.ObjectId) {
  for (const post of await CommentModel.distinct("post", { author })) {
    const mine = await CommentModel.find({ post, author }, { _id: 1 }).lean();
    await deleteThreads(post, mine.map((c) => c._id));
  }
}

async function deleteLikes(user: Types.ObjectId) {
  for (;;) {
    const rows = await LikeModel.find({ user }, { post: 1 }).limit(BATCH).lean();
    if (!rows.length) return;
    await LikeModel.deleteMany({ _id: { $in: rows.map((l) => l._id) } });
    await PostModel.updateMany({ _id: { $in: rows.map((l) => l.post) } }, { $inc: { likeCount: -1 } });
  }
}

async function deleteFollows(id: Types.ObjectId) {
  for (const [mine, theirs, count] of [
    ["follower", "following", "followerCount"],
    ["following", "follower", "followingCount"],
  ] as const) {
    for (;;) {
      const rows = await FollowModel.find({ [mine]: id }).limit(BATCH).lean();
      if (!rows.length) break;
      await FollowModel.deleteMany({ _id: { $in: rows.map((f) => f._id) } });
      await UserModel.updateMany({ _id: { $in: rows.map((f) => f[theirs]) } }, { $inc: { [count]: -1 } });
    }
  }
}
