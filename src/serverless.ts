// Entry point for Vercel: one function serves every route. The database connection is made on the
// first request and reused while this copy of the function stays warm.
import type { IncomingMessage, ServerResponse } from "node:http";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadEnv } from "./env.js";
import { googleVerifier } from "./lib/google.js";
import { imageStore } from "./lib/uploads.js";

type App = ReturnType<typeof createApp>;
let ready: Promise<App> | undefined;

async function init(): Promise<App> {
  const env = loadEnv();
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
  await mongoose.connect(env.MONGODB_URI, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 });
  return createApp({ env, verifyGoogle: googleVerifier(env.GOOGLE_CLIENT_ID), storeImage: imageStore(env) });
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // If connecting fails, forget the attempt so the next request tries again.
  ready ??= init().catch((err: unknown) => {
    ready = undefined;
    throw err;
  });
  let app: App;
  try {
    app = await ready;
  } catch (err) {
    console.error(JSON.stringify({ level: 50, msg: "could not start", reason: err instanceof Error ? err.message : String(err) }));
    res.writeHead(503, { "Content-Type": "application/json", "Retry-After": "5" });
    res.end(JSON.stringify({ error: { message: "The server can't reach its database. Please try again in a moment." } }));
    return;
  }
  app(req as never, res as never);
}
