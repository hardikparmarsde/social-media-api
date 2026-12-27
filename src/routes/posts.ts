import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { PostModel } from "../models/post.js";
import { UserModel } from "../models/user.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../models/social.js";
import { forbidden, HttpError, notFound, parse, param } from "../lib/errors.js";
import { cursorFilter, page } from "../lib/cursor.js";
import { extractTags } from "../lib/tags.js";
import { searchWords } from "../lib/words.js";
import { posts, publicUser } from "../lib/serialize.js";
import { notify, unnotify } from "../lib/notify.js";
import { imageUpload, type ImageStore } from "../lib/uploads.js";
import { requireUser, userId } from "../middleware/auth.js";

const feedQuery = z.object({
  feed: z.enum(["all", "following"]).default("all"),
  tag: z.string().trim().toLowerCase().max(40).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
const postText = z.string().trim().max(2000, "Keep posts under 2000 characters").default("");
const postBody = z.object({ text: postText });
const newPostBody = z.object({ text: postText, imageUrl: z.string().url().max(500).optional() });

async function ownPost(id: string, viewer: string) {
  if (!Types.ObjectId.isValid(id)) throw notFound("Post");
  const post = await PostModel.findById(id);
  if (!post) throw notFound("Post");
  if (post.author.toString() !== viewer) throw forbidden();
  return post;
}

async function one(id: string, viewer: string | null) {
  const post = await PostModel.findById(id).populate("author").lean();
  if (!post) throw notFound("Post");
  return (await posts([post as never], viewer))[0];
}

export function postRoutes(opts: { storeImage: ImageStore }) {
  const r = Router();

  r.get("/", async (req, res) => {
    const q = parse(feedQuery, req.query);
    const filter: Record<string, unknown> = { ...cursorFilter(q.cursor) };
    if (q.tag) filter.tags = q.tag;
    if (q.feed === "following") {
      if (!req.userId) throw new HttpError(401, "Sign in to see posts from people you follow");
      const following = await FollowModel.find({ follower: req.userId }, { following: 1 }).lean();
      filter.author = { $in: [...following.map((f) => f.following), new Types.ObjectId(req.userId)] };
    }
    const rows = await PostModel.find(filter).sort({ createdAt: -1, _id: -1 }).limit(q.limit + 1).populate("author").lean();
    const { items, nextCursor } = page(rows, q.limit);
    res.json({ items: await posts(items as never, req.userId ?? null), nextCursor });
  });

  r.post("/", requireUser, imageUpload.single("image"), async (req, res) => {
    // The photo comes as a file (local development) or as the link of a direct upload to the image host.
    const { text, imageUrl: uploaded } = parse(newPostBody, req.body);
    if (uploaded && !opts.storeImage.owns(uploaded, "posts")) throw new HttpError(400, "That photo wasn't uploaded here");
    if (!text && !req.file && !uploaded) throw new HttpError(400, "Write something or add a photo");
    const imageUrl = req.file ? await opts.storeImage.save(req.file, "posts") : (uploaded ?? null);
    const post = await PostModel.create({ author: userId(req), text, imageUrl, tags: extractTags(text), words: searchWords(text) });
    await UserModel.updateOne({ _id: userId(req) }, { $inc: { postCount: 1 } });
    res.status(201).json({ post: await one(post.id, userId(req)) });
  });

  r.get("/:id", async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Post");
    res.json({ post: await one(param(req, "id"), req.userId ?? null) });
  });

  r.patch("/:id", requireUser, async (req, res) => {
    const post = await ownPost(param(req, "id"), userId(req));
    const { text } = parse(postBody, req.body);
    if (!text && !post.imageUrl) throw new HttpError(400, "A post needs text or a photo");
    post.text = text;
    post.tags = extractTags(text);
    post.words = searchWords(text);
    post.editedAt = new Date();
    await post.save();
    res.json({ post: await one(post.id, userId(req)) });
  });

  r.delete("/:id", requireUser, async (req, res) => {
    const post = await ownPost(param(req, "id"), userId(req));
    // Two deletes at once both get here, but only one removes the row, and only that one changes the count.
    const { deletedCount } = await PostModel.deleteOne({ _id: post._id });
    if (deletedCount) await UserModel.updateOne({ _id: post.author }, { $inc: { postCount: -1 } });
    await Promise.all([
      LikeModel.deleteMany({ post: post._id }),
      CommentModel.deleteMany({ post: post._id }),
      NotificationModel.deleteMany({ post: post._id }),
    ]);
    res.status(204).end();
  });

  r.put("/:id/like", requireUser, async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Post");
    const post = await PostModel.findById(param(req, "id"));
    if (!post) throw notFound("Post");
    const result = await LikeModel.updateOne(
      { post: post._id, user: userId(req) },
      { $setOnInsert: { post: post._id, user: userId(req) } },
      { upsert: true },
    );
    if (result.upsertedCount) {
      await PostModel.updateOne({ _id: post._id }, { $inc: { likeCount: 1 } });
      await notify({ recipient: post.author, actor: userId(req), type: "like", post: post._id });
    }
    res.json({ post: await one(post.id, userId(req)) });
  });

  r.delete("/:id/like", requireUser, async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Post");
    const post = await PostModel.findById(param(req, "id"));
    if (!post) throw notFound("Post");
    const result = await LikeModel.deleteOne({ post: post._id, user: userId(req) });
    if (result.deletedCount) {
      await PostModel.updateOne({ _id: post._id }, { $inc: { likeCount: -1 } });
      await unnotify({ recipient: post.author, actor: userId(req), type: "like", post: post._id });
    }
    res.json({ post: await one(post.id, userId(req)) });
  });

  r.get("/:id/comments", async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Post");
    const limit = parse(z.coerce.number().int().min(1).max(500).default(500), req.query.limit);
    const rows = await CommentModel.find({ post: param(req, "id"), ...cursorFilter(req.query.cursor as string | undefined, "oldest") })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit + 1)
      .populate("author")
      .lean();
    const { items, nextCursor } = page(rows, limit);
    res.json({
      nextCursor,
      items: items.map((c) => ({
        id: c._id.toString(),
        parentId: c.parent?.toString() ?? null,
        author: c.author && "name" in c.author ? publicUser(c.author as never) : null,
        text: c.text,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  });

  r.post("/:id/comments", requireUser, async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Post");
    const body = parse(
      z.object({
        text: z.string().trim().min(1, "Write a comment").max(1000, "Keep comments under 1000 characters"),
        parentId: z.string().nullish(),
      }),
      req.body,
    );
    const post = await PostModel.findById(param(req, "id"));
    if (!post) throw notFound("Post");
    let parent = null;
    if (body.parentId) {
      parent = Types.ObjectId.isValid(body.parentId) ? await CommentModel.findOne({ _id: body.parentId, post: post._id }) : null;
      if (!parent) throw new HttpError(400, "The comment you're replying to was deleted");
    }
    const comment = await CommentModel.create({ post: post._id, author: userId(req), parent: parent?._id ?? null, text: body.text });
    await PostModel.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
    await notify({ recipient: post.author, actor: userId(req), type: "comment", post: post._id, comment: comment._id });
    if (parent && parent.author.toString() !== post.author.toString()) {
      await notify({ recipient: parent.author, actor: userId(req), type: "reply", post: post._id, comment: comment._id });
    }
    const author = await UserModel.findById(userId(req)).lean();
    res.status(201).json({
      comment: { id: comment.id, parentId: parent?.id ?? null, author: author ? publicUser(author) : null, text: comment.text, createdAt: comment.createdAt.toISOString() },
    });
  });

  return r;
}

export function commentRoutes() {
  const r = Router();
  /** The comment's author or the post's author may delete it; its replies go with it. */
  r.delete("/:id", requireUser, async (req, res) => {
    if (!Types.ObjectId.isValid(param(req, "id"))) throw notFound("Comment");
    const comment = await CommentModel.findById(param(req, "id"));
    if (!comment) throw notFound("Comment");
    const post = await PostModel.findById(comment.post);
    const viewer = userId(req);
    if (comment.author.toString() !== viewer && post?.author.toString() !== viewer) throw forbidden();
    // Read who-answers-whom for this post once, then walk the replies in memory: one query, however long the thread.
    const replies = new Map<string, Types.ObjectId[]>();
    for (const c of await CommentModel.find({ post: comment.post, parent: { $ne: null } }, { parent: 1 }).lean()) {
      const siblings = replies.get(c.parent!.toString());
      if (siblings) siblings.push(c._id);
      else replies.set(c.parent!.toString(), [c._id]);
    }
    const doomed = [comment._id];
    for (let i = 0; i < doomed.length; i++) doomed.push(...(replies.get(doomed[i]!.toString()) ?? []));
    // Count what was really removed: a second delete at the same moment removes nothing.
    const { deletedCount } = await CommentModel.deleteMany({ _id: { $in: doomed } });
    await NotificationModel.deleteMany({ post: comment.post, comment: { $in: doomed } });
    if (post && deletedCount) await PostModel.updateOne({ _id: post._id }, { $inc: { commentCount: -deletedCount } });
    res.json({ deleted: deletedCount });
  });
  return r;
}
