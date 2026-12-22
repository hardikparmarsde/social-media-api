import { Router } from "express";
import { z } from "zod";
import { UserModel } from "../models/user.js";
import { PostModel } from "../models/post.js";
import { parse } from "../lib/errors.js";
import { posts, profile } from "../lib/serialize.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function searchRoutes() {
  const r = Router();
  r.get("/", async (req, res) => {
    const { q } = parse(z.object({ q: z.string().trim().min(1, "Type something to search").max(100) }), req.query);
    const term = q.replace(/^[@#]/, "");
    const rx = new RegExp(escape(term), "i");
    const [users, found] = await Promise.all([
      UserModel.find({ username: { $ne: null }, $or: [{ username: rx }, { name: rx }] }).sort({ followerCount: -1 }).limit(5).lean(),
      PostModel.find(q.startsWith("#") ? { tags: term.toLowerCase() } : { $or: [{ text: rx }, { tags: term.toLowerCase() }] })
        .sort({ createdAt: -1 })
        .limit(20)
        .populate("author")
        .lean(),
    ]);
    res.json({ users: users.map((u) => profile(u, null)), posts: await posts(found as never, req.userId ?? null) });
  });

  /** Tags used most in the last two weeks. */
  r.get("/trending-tags", async (_req, res) => {
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const tags = await PostModel.aggregate<{ _id: string; count: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $unwind: "$tags" },
      { $group: { _id: "$tags", count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 8 },
    ]);
    res.json({ tags: tags.map((t) => ({ tag: t._id, count: t.count })) });
  });
  return r;
}
