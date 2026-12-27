// Starts a throwaway MongoDB for benchmarks. It can only ever be a local process: nothing here
// reads MONGODB_URI, so the real database can't be seeded or load tested by mistake.
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";

export const DATA_DIR = path.join(os.tmpdir(), "linksphere-bench");
export const BENCH_SECRET = "bench-only-secret-bench-only-secret-bench";

/** `keep` stores the files in DATA_DIR, so "before" and "after" runs read the same data. */
export async function benchMongo(keep: boolean) {
  if (keep) mkdirSync(DATA_DIR, { recursive: true });
  const mongo = await MongoMemoryServer.create({
    instance: { launchTimeout: 60_000, storageEngine: "wiredTiger", args: ["--wiredTigerCacheSizeGB", "0.5"], ...(keep ? { dbPath: DATA_DIR } : {}) },
  });
  return { uri: mongo.getUri("linksphere-bench"), stop: () => mongo.stop({ doCleanup: !keep }) };
}

export const seeded = () => existsSync(path.join(DATA_DIR, "WiredTiger"));
