import type { Request, Response } from "express";
import mongoose from "mongoose";

/** Asks the database a real question, so "ok" means requests can be served. 503 when it can't answer in 2 s. */
export async function health(_req: Request, res: Response) {
  let timer: NodeJS.Timeout | undefined;
  const up = await Promise.race([
    mongoose.connection.readyState === 1 ? mongoose.connection.db!.command({ ping: 1 }).then(() => true, () => false) : false,
    new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), 2000))),
  ]);
  clearTimeout(timer);
  res.status(up ? 200 : 503).json({ ok: up, db: up ? "up" : "down" });
}
