import type { Types } from "mongoose";
import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { DEMO_EMAIL, UserModel } from "../models/user.js";
import { PostModel } from "../models/post.js";
import { FollowModel } from "../models/social.js";
import { HttpError, notFound, parse, param } from "../lib/errors.js";
import { cursorFilter, page } from "../lib/cursor.js";
import { isFollowing, me, posts, profile, publicUser } from "../lib/serialize.js";
import { notifyUndoable, unnotify } from "../lib/notify.js";
import { searchWords } from "../lib/words.js";
import { usernameIdeas, usernameSchema } from "../lib/username.js";
import { discard, imageUpload, type ImageStore } from "../lib/uploads.js";
import { deleteAccount } from "../lib/deleteAccount.js";
import { endSession } from "../lib/session.js";
import type { GoogleVerifier } from "../lib/google.js";
import { deleteAccountLimit } from "../middleware/limits.js";
import { requireUser, userId } from "../middleware/auth.js";

const limitSchema = z.coerce.number().int().min(1).max(50).default(10);

async function findByUsername(username: string) {
  const user = await UserModel.findOne({ username: username.toLowerCase() });
  if (!user) throw notFound("User");
  return user;
}

export function userRoutes(opts: { storeImage: ImageStore; verifyGoogle: GoogleVerifier | null; production: boolean; limits: boolean }) {
  const r = Router();

  r.get("/check-username", async (req, res) => {
    const result = usernameSchema.safeParse(req.query.username);
    if (!result.success) return res.json({ available: false, reason: result.error.issues[0]?.message });
    const taken = await UserModel.exists({ username: result.data, _id: { $ne: req.userId ?? null } });
    res.json({ available: !taken, reason: taken ? "That username is taken" : null });
  });

  /** Free usernames to suggest during onboarding. */
  r.get("/username-ideas", requireUser, async (req, res) => {
    const user = await UserModel.findById(userId(req));
    if (!user) throw notFound("User");
    const base = usernameIdeas(user.name);
    const candidates = [...base, ...base.map((b) => `${b.slice(0, 16)}${Math.floor(100 + Math.random() * 900)}`)];
    const taken = new Set((await UserModel.find({ username: { $in: candidates } }, { username: 1 }).lean()).map((u) => u.username));
    res.json({ ideas: candidates.filter((c) => !taken.has(c)).slice(0, 3) });
  });

  r.patch("/me", requireUser, async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1, "Enter your name").max(60).optional(),
        username: usernameSchema.optional(),
        bio: z.string().trim().max(160, "Keep your bio under 160 characters").optional(),
      }),
      req.body,
    );
    if (body.username && (await UserModel.exists({ username: body.username, _id: { $ne: userId(req) } }))) {
      throw new HttpError(409, "That username is taken", { fields: { username: "That username is taken" } });
    }
    const user = await UserModel.findById(userId(req), "+passwordHash");
    if (!user) throw notFound("User");
    user.set(body);
    user.words = searchWords(user.name, user.username ?? "");
    await user.save();
    res.json({ user: me(user) });
  });

  r.post("/me/avatar", requireUser, imageUpload.single("image"), async (req, res) => {
    const uploaded: unknown = req.body?.imageUrl;
    let avatarUrl: string;
    if (req.file) avatarUrl = await opts.storeImage.save(req.file, "avatars");
    else if (typeof uploaded === "string" && uploaded.length <= 500 && opts.storeImage.owns(uploaded, "avatars", userId(req))) avatarUrl = uploaded;
    else throw new HttpError(400, "Choose an image");
    const user = await UserModel.findById(userId(req), "+passwordHash");
    if (!user) throw notFound("User");
    const before = user.avatarUrl;
    user.avatarUrl = avatarUrl;
    await user.save();
    if (before && before !== avatarUrl) await discard(opts.storeImage, before, req);
    res.json({ user: me(user) });
  });

  /**
   * Deletes the account for good. Being signed in isn't enough: the password is asked again, or a fresh
   * Google sign-in for accounts without one. A POST, because some proxies drop the body of a DELETE.
   */
  r.post("/me/delete", requireUser, ...(opts.limits ? [deleteAccountLimit()] : []), async (req, res) => {
    const body = parse(z.object({ password: z.string().max(200).optional(), credential: z.string().optional() }), req.body);
    const user = await UserModel.findById(userId(req), "+passwordHash");
    if (!user) throw notFound("User");
    if (user.email === DEMO_EMAIL) throw new HttpError(403, "The demo account is shared by everyone, so it can't be deleted");
    if (user.passwordHash) {
      if (!body.password || !(await bcrypt.compare(body.password, user.passwordHash))) {
        throw new HttpError(403, "Wrong password", { fields: { password: "Wrong password" } });
      }
    } else {
      const google = body.credential && opts.verifyGoogle ? await opts.verifyGoogle(body.credential).catch(() => null) : null;
      if (!google || google.googleId !== user.googleId) throw new HttpError(403, "Confirm with the Google account you sign in with");
    }
    await deleteAccount(user._id, opts.storeImage);
    endSession(res, opts.production);
    res.status(204).end();
  });

  /** People to follow: active users the viewer doesn't follow yet. */
  r.get("/suggestions", async (req, res) => {
    const exclude = req.userId
      ? [req.userId, ...(await FollowModel.find({ follower: req.userId }, { following: 1 }).lean()).map((f) => f.following.toString())]
      : [];
    const users = await UserModel.find({ _id: { $nin: exclude }, username: { $ne: null } })
      .sort({ followerCount: -1, postCount: -1, createdAt: -1 })
      .limit(5)
      .lean();
    res.json({ users: users.map((u) => profile(u, req.userId ? false : null)) });
  });

  r.get("/:username", async (req, res) => {
    const user = await findByUsername(param(req, "username"));
    res.json({ user: profile(user, await isFollowing(req.userId ?? null, user.id)) });
  });

  r.get("/:username/posts", async (req, res) => {
    const user = await findByUsername(param(req, "username"));
    const limit = parse(limitSchema, req.query.limit);
    const rows = await PostModel.find({ author: user._id, ...cursorFilter(req.query.cursor as string | undefined) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate("author")
      .lean();
    const { items, nextCursor } = page(rows, limit);
    res.json({ items: await posts(items as never, req.userId ?? null), nextCursor });
  });

  r.post("/:username/follow", requireUser, async (req, res) => {
    const target = await findByUsername(param(req, "username"));
    if (target.id === userId(req)) throw new HttpError(400, "You can't follow yourself");
    const created = await FollowModel.updateOne(
      { follower: userId(req), following: target._id },
      { $setOnInsert: { follower: userId(req), following: target._id } },
      { upsert: true },
    );
    const follow = created.upsertedId as Types.ObjectId | null;
    if (follow) {
      await UserModel.updateOne({ _id: target._id }, { $inc: { followerCount: 1 } });
      await UserModel.updateOne({ _id: userId(req) }, { $inc: { followingCount: 1 } });
      await notifyUndoable(follow, () => FollowModel.exists({ _id: follow }), { recipient: target._id, actor: userId(req), type: "follow" });
    }
    const fresh = await UserModel.findById(target._id);
    res.json({ user: profile(fresh!, true) });
  });

  r.delete("/:username/follow", requireUser, async (req, res) => {
    const target = await findByUsername(param(req, "username"));
    const before = new Date();
    const follow = await FollowModel.findOneAndDelete({ follower: userId(req), following: target._id });
    if (follow) {
      await UserModel.updateOne({ _id: target._id }, { $inc: { followerCount: -1 } });
      await UserModel.updateOne({ _id: userId(req) }, { $inc: { followingCount: -1 } });
      await unnotify(follow._id, before, { recipient: target._id, actor: userId(req), type: "follow" });
    }
    const fresh = await UserModel.findById(target._id);
    res.json({ user: profile(fresh!, false) });
  });

  for (const which of ["followers", "following"] as const) {
    r.get(`/:username/${which}`, async (req, res) => {
      const user = await findByUsername(param(req, "username"));
      const limit = parse(limitSchema, req.query.limit);
      const filter = which === "followers" ? { following: user._id } : { follower: user._id };
      const rows = await FollowModel.find({ ...filter, ...cursorFilter(req.query.cursor as string | undefined) })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .populate(which === "followers" ? "follower" : "following")
        .lean();
      const { items, nextCursor } = page(rows, limit);
      const people = items.map((f) => (which === "followers" ? f.follower : f.following) as never).filter(Boolean);
      res.json({ items: people.map((u) => publicUser(u)), nextCursor });
    });
  }

  return r;
}
