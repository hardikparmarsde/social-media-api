// The real app, started as its own process so the load generator doesn't share its CPU thread.
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/env.js";
import { imageStore } from "../src/lib/uploads.js";
import { backfillWords } from "../src/scripts/backfill-words.js";
import { BENCH_SECRET } from "./db.js";

const uri = process.argv[2]!;
if (!uri.startsWith("mongodb://127.0.0.1:")) throw new Error("The benchmark server only connects to a local database");
// NODE_ENV=test turns off request logs and raises the rate limits. The pool size matches src/serverless.ts.
const env = loadEnv({ NODE_ENV: "test", JWT_SECRET: BENCH_SECRET });
await mongoose.connect(uri, { maxPoolSize: 5 });
await mongoose.syncIndexes();
// Data seeded before search words existed gets them now, like the real database will.
await backfillWords();
const server = createApp({ env, verifyGoogle: null, storeImage: imageStore(env) }).listen(0, "0.0.0.0", () => {
  const addr = server.address();
  process.send?.({ port: typeof addr === "object" ? addr?.port : 0 });
});
