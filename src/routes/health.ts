import type { Request, Response } from "express";
import mongoose from "mongoose";

/**
 * Asks the database a real question, so "ok" means requests can be served. 503 when it can't answer in 5 s.
 * Mongoose's own "connected" flag isn't used: when a paused Vercel function wakes up it can say
 * "disconnected" for a moment, although the next query simply reconnects.
 */
export async function health(_req: Request, res: Response) {
  let timer: NodeJS.Timeout | undefined;
  const up = await Promise.race([
    mongoose.connection.db?.command({ ping: 1 }).then(() => true, () => false) ?? false,
    new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), 5000))),
  ]);
  clearTimeout(timer);
  res.status(up ? 200 : 503).json({ ok: up, db: up ? "up" : "down" });
}
