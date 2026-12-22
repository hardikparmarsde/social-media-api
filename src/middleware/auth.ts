import type { NextFunction, Request, Response } from "express";
import { readSession, SESSION_COOKIE } from "../lib/session.js";
import { HttpError } from "../lib/errors.js";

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

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.userId) return next(new HttpError(401, "Please sign in first"));
  next();
}

/** The signed-in user's id; only call after requireUser. */
export const userId = (req: Request): string => req.userId!;
