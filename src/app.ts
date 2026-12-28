import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import type { DestinationStream } from "pino";
import { clientOrigins, type Env } from "./env.js";
import type { GoogleVerifier } from "./lib/google.js";
import { UPLOAD_DIR, type ImageStore } from "./lib/uploads.js";
import { readUser, requireUser, userId } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { requestLogger } from "./middleware/logging.js";
import { generalLimit, reportLimit } from "./middleware/limits.js";
import { clientErrorRoutes } from "./routes/clientErrors.js";
import { health } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/users.js";
import { commentRoutes, postRoutes } from "./routes/posts.js";
import { notificationRoutes } from "./routes/notifications.js";
import { searchRoutes } from "./routes/search.js";

export interface AppDeps {
  env: Env;
  verifyGoogle: GoogleVerifier | null;
  storeImage: ImageStore;
  /** Rate limits are on except in tests, which can turn them on to test them. */
  limits?: boolean;
  /** Where tests read the logs. */
  logStream?: DestinationStream;
}

export function createApp({ env, verifyGoogle, storeImage, limits = env.NODE_ENV !== "test", logStream }: AppDeps) {
  const app = express();
  const production = env.NODE_ENV === "production";
  const testing = env.NODE_ENV === "test";

  // Render and Vercel sit in front of the app; trust them for the client IP used by rate limits.
  app.set("trust proxy", production ? 2 : false);
  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: clientOrigins(env), credentials: true }));
  if (!testing || logStream) app.use(requestLogger(production, logStream));
  // Answers depend on who asks, so no shared cache may keep them.
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(readUser(env.JWT_SECRET));

  app.get("/health", health);
  if (!production) app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

  if (limits) app.use(generalLimit());
  app.use("/auth", authRoutes({ secret: env.JWT_SECRET, production, verifyGoogle, limits }));
  // Signed details for uploading a photo straight from the browser to the image host.
  app.post("/images/sign", requireUser, (req, res) => {
    const folder = req.body?.folder === "avatars" ? "avatars" : "posts";
    res.json({ direct: storeImage.direct(folder, userId(req)) });
  });
  app.use("/users", userRoutes({ storeImage, verifyGoogle, production, limits }));
  app.use("/posts", postRoutes({ storeImage }));
  app.use("/comments", commentRoutes());
  app.use("/notifications", notificationRoutes());
  app.use("/search", searchRoutes());
  app.use("/client-errors", ...(limits ? [reportLimit()] : []), clientErrorRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
