import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { HttpError } from "../lib/errors.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { message: "This endpoint doesn't exist" } });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { message: err.message, ...(err.details ? { details: err.details } : {}) } });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === "LIMIT_FILE_SIZE" ? "Images can be at most 5 MB" : "That upload didn't work";
    return res.status(400).json({ error: { message } });
  }
  if (err instanceof mongoose.Error.CastError) {
    return res.status(404).json({ error: { message: "Not found" } });
  }
  if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
    return res.status(400).json({ error: { message: "The request body isn't valid JSON" } });
  }
  req.log?.error({ err }, "unhandled error");
  res.status(500).json({ error: { message: "Something went wrong on our side. Please try again." } });
}
