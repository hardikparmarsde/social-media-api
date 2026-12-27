// Fills in the search words of posts and people saved before search used them. Safe to run again.
//   npm run backfill:words
import mongoose, { type Model } from "mongoose";
import { PostModel } from "../models/post.js";
import { UserModel } from "../models/user.js";
import { searchWords } from "../lib/words.js";

async function fill<T extends object>(model: Model<T>, words: (doc: T) => string[]) {
  let changed = 0;
  let batch: object[] = [];
  const flush = async () => {
    if (batch.length) await model.collection.bulkWrite(batch as never, { ordered: false });
    changed += batch.length;
    batch = [];
  };
  // The driver is used directly so updatedAt stays as it was.
  for await (const doc of model.find({ words: { $exists: false } } as never).lean().cursor({ batchSize: 1000 })) {
    batch.push({ updateOne: { filter: { _id: (doc as { _id: unknown })._id }, update: { $set: { words: words(doc as T) } } } });
    if (batch.length === 1000) await flush();
  }
  await flush();
  return changed;
}

export async function backfillWords() {
  const posts = await fill(PostModel, (p) => searchWords(p.text));
  const users = await fill(UserModel, (u) => searchWords(u.name, u.username ?? ""));
  return { posts, users };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/scripts/backfill-words.ts")) {
  const { loadEnv } = await import("../env.js");
  const env = loadEnv();
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
  await mongoose.connect(env.MONGODB_URI);
  console.log("Filled in search words:", await backfillWords());
  await mongoose.disconnect();
}
