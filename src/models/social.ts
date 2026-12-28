import { Schema, model } from "mongoose";

const likeSchema = new Schema(
  {
    post: { type: Schema.Types.ObjectId, ref: "Post", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);
likeSchema.index({ post: 1, user: 1 }, { unique: true });
likeSchema.index({ user: 1, post: 1 });
export const LikeModel = model("Like", likeSchema);

const commentSchema = new Schema(
  {
    post: { type: Schema.Types.ObjectId, ref: "Post", required: true },
    author: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** The comment this one replies to, or null for a top-level comment. */
    parent: { type: Schema.Types.ObjectId, ref: "Comment", default: null },
    text: { type: String, required: true, trim: true, maxlength: 1000 },
  },
  { timestamps: true },
);
// Oldest first, with the id to break ties: the order the comments page through.
commentSchema.index({ post: 1, createdAt: 1, _id: 1 });
commentSchema.index({ author: 1 });
export const CommentModel = model("Comment", commentSchema);

const followSchema = new Schema(
  {
    follower: { type: Schema.Types.ObjectId, ref: "User", required: true },
    following: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);
followSchema.index({ follower: 1, following: 1 }, { unique: true });
// These end in _id because the lists sort by createdAt and then _id. An index that stops at createdAt
// can't give that order, so MongoDB would read and sort every row to return one page.
followSchema.index({ following: 1, createdAt: -1, _id: -1 });
followSchema.index({ follower: 1, createdAt: -1, _id: -1 });
export const FollowModel = model("Follow", followSchema);

export const NOTIFICATION_TYPES = ["like", "comment", "reply", "follow"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const notificationSchema = new Schema(
  {
    recipient: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    post: { type: Schema.Types.ObjectId, ref: "Post", default: null },
    comment: { type: Schema.Types.ObjectId, ref: "Comment", default: null },
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);
notificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipient: 1, read: 1 });
// Used to take notifications back when a post, comment or like is removed.
notificationSchema.index({ post: 1, comment: 1 });
notificationSchema.index({ actor: 1 });
export const NotificationModel = model("Notification", notificationSchema);
