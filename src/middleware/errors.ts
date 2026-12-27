import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { HttpError } from "../lib/errors.js";
import { MAX_IMAGE_BYTES } from "../lib/uploads.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { message: "This endpoint doesn't exist" } });
}

const field = (err: unknown, name: string): unknown => (err && typeof err === "object" ? (err as Record<string, unknown>)[name] : undefined);

/** True when a unique index refused a write: someone else saved the same value first. */
export const isDuplicate = (err: unknown) => field(err, "code") === 11000;

/** Turns an error that is the sender's fault into an HttpError. Returns null when the fault is ours. */
function clientFault(err: unknown): HttpError | null {
  if (err instanceof HttpError) return err;
  if (err instanceof multer.MulterError) {
    return new HttpError(400, err.code === "LIMIT_FILE_SIZE" ? `Images can be at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB` : "That upload didn't work");
  }
  if (err instanceof mongoose.Error.CastError) return new HttpError(404, "Not found");
  if (isDuplicate(err)) {
    const taken = Object.keys((field(err, "keyPattern") as object | undefined) ?? {});
    if (taken.includes("email")) return new HttpError(409, "An account with this email already exists. Sign in instead.");
    if (taken.includes("username")) return new HttpError(409, "That username is taken", { fields: { username: "That username is taken" } });
    return new HttpError(409, "That was already saved");
  }
  if (field(err, "type") === "entity.parse.failed") return new HttpError(400, "The request body isn't valid JSON");
  if (field(err, "type") === "entity.too.large") return new HttpError(413, "That's too much data to send at once");
  // Express marks other bad input, like broken %-codes in the address, with a 4xx status.
  const status = field(err, "status");
  if (typeof status === "number" && status >= 400 && status < 500) return new HttpError(status, "That request isn't valid");
  return null;
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const known = clientFault(err);
  if (known) {
    return res.status(known.status).json({ error: { message: known.message, ...(known.details ? { details: known.details } : {}) } });
  }
  req.log?.error({ err }, "unhandled error");
  res.status(500).json({ error: { message: "Something went wrong on our side. Please try again.", requestId: req.id } });
}
