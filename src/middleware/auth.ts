import type { NextFunction, Request, Response } from "express";
import { readSession, SESSION_COOKIE } from "../lib/session.js";
import { HttpError } from "../lib/errors.js";
import { canWrite, UserModel } from "../models/user.js";

declare module "express-serve-static-core" {
  interface Request {
    /** Set when the request has a valid session. */
    userId?: string;
  }
}

export function readUser(secret: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const id = readSession(req.cookies?.[SESSION_COOKIE], secret);
    if (id) req.userId = id;
    next();
  };
}

export async function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.userId) throw new HttpError(401, "Please sign in first");
  // A session lasts days and can outlive its account, for example on another device. Reading is harmless,
  // but a deleted account must not be able to post.
  if (req.method !== "GET" && !(await UserModel.exists({ _id: req.userId, ...canWrite() }))) throw new HttpError(401, "Please sign in again");
  next();
}

/** The signed-in user's id; only call after requireUser. */
export const userId = (req: Request): string => req.userId!;
