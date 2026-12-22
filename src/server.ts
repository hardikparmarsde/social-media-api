import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadEnv } from "./env.js";
import { googleVerifier } from "./lib/google.js";
import { imageStore } from "./lib/uploads.js";

export async function start(overrides: Partial<NodeJS.ProcessEnv> = {}) {
  const env = loadEnv({ ...process.env, ...overrides });
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is not set. Copy .env.example to .env, or run `npm run dev:memory`.");
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.syncIndexes();
  if (!env.GOOGLE_CLIENT_ID) console.warn("GOOGLE_CLIENT_ID is not set: Google sign-in is turned off.");
  const app = createApp({ env, verifyGoogle: googleVerifier(env.GOOGLE_CLIENT_ID), storeImage: imageStore(env) });
  const server = app.listen(env.PORT, () => console.log(`API listening on http://localhost:${env.PORT}`));
  const stop = async () => {
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return server;
}

