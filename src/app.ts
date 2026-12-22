import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { pinoHttp } from "pino-http";
import mongoose from "mongoose";
import { clientOrigins, type Env } from "./env.js";
import type { GoogleVerifier } from "./lib/google.js";
import { UPLOAD_DIR, type ImageStore } from "./lib/uploads.js";
import { readUser, requireUser } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/users.js";
import { commentRoutes, postRoutes } from "./routes/posts.js";
import { notificationRoutes } from "./routes/notifications.js";
import { searchRoutes } from "./routes/search.js";

export interface AppDeps {
  env: Env;
  verifyGoogle: GoogleVerifier | null;
  storeImage: ImageStore;
}

export function createApp({ env, verifyGoogle, storeImage }: AppDeps) {
  const app = express();
  const production = env.NODE_ENV === "production";
  const testing = env.NODE_ENV === "test";

  // Render and Vercel sit in front of the app; trust them for the client IP used by rate limits.
  app.set("trust proxy", production ? 2 : false);
  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: clientOrigins(env), credentials: true }));
  if (!testing) app.use(pinoHttp({ level: production ? "info" : "warn", autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(readUser(env.JWT_SECRET));

  const limit = (windowMinutes: number, max: number) =>
    rateLimit({
      windowMs: windowMinutes * 60_000,
      limit: testing ? 10_000 : max,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: { message: "Too many requests. Please wait a minute and try again." } },
    });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? "up" : "down" });
  });
  if (!production) app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

  app.use(limit(1, 300));
  app.use("/auth", limit(15, 30), authRoutes({ secret: env.JWT_SECRET, production, verifyGoogle }));
  // Signed details for uploading a photo straight from the browser to the image host.
  app.post("/images/sign", requireUser, (req, res) => {
    const folder = req.body?.folder === "avatars" ? "avatars" : "posts";
    res.json({ direct: storeImage.direct(folder) });
  });
  app.use("/users", userRoutes({ storeImage }));
  app.use("/posts", postRoutes({ storeImage }));
  app.use("/comments", commentRoutes());
  app.use("/notifications", notificationRoutes());
  app.use("/search", searchRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
