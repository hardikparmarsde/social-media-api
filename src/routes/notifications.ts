import { Router } from "express";
import { z } from "zod";
import { NotificationModel } from "../models/social.js";
import { parse } from "../lib/errors.js";
import { cursorFilter, page } from "../lib/cursor.js";
import { publicUser } from "../lib/serialize.js";
import { requireUser, userId } from "../middleware/auth.js";

export function notificationRoutes() {
  const r = Router();
  r.use(requireUser);

  r.get("/", async (req, res) => {
    const limit = parse(z.coerce.number().int().min(1).max(50).default(20), req.query.limit);
    const rows = await NotificationModel.find({ recipient: userId(req), ...cursorFilter(req.query.cursor as string | undefined) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate("actor")
      .populate("post", "text imageUrl")
      .lean();
    const { items, nextCursor } = page(rows, limit);
    res.json({
      items: items
        .filter((n) => n.actor && "name" in n.actor)
        .map((n) => {
          const post = n.post as { _id: { toString(): string }; text?: string; imageUrl?: string | null } | null;
          return {
            id: n._id.toString(),
            type: n.type,
            actor: publicUser(n.actor as never),
            post: post ? { id: post._id.toString(), text: (post.text ?? "").slice(0, 80), imageUrl: post.imageUrl ?? null } : null,
            read: n.read,
            createdAt: n.createdAt.toISOString(),
          };
        }),
      nextCursor,
    });
  });

  r.get("/unread-count", async (req, res) => {
    // The badge shows "99+", so there is no need to count further than 100.
    res.json({ count: await NotificationModel.countDocuments({ recipient: userId(req), read: false }).limit(100) });
  });

  r.post("/read", async (req, res) => {
    await NotificationModel.updateMany({ recipient: userId(req), read: false }, { read: true });
    res.status(204).end();
  });

  return r;
}
