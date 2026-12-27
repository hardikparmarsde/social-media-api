// Sends requests at the same moment on purpose, then checks that the stored numbers are still right.
// Also times deleting a long thread, and tries odd input. Uses its own empty in-memory database.
//   npm run bench:races -- before     → bench/results/races-before.json
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import mongoose, { Types } from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/env.js";
import { imageStore } from "../src/lib/uploads.js";
import { UserModel } from "../src/models/user.js";
import { PostModel } from "../src/models/post.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../src/models/social.js";
import { benchMongo, BENCH_SECRET } from "./db.js";

const label = process.argv[2] ?? "run";
const TRIALS = 20;
const mongo = await benchMongo(false);
await mongoose.connect(mongo.uri);
await mongoose.syncIndexes();
const env = loadEnv({ NODE_ENV: "test", JWT_SECRET: BENCH_SECRET });
const server = http.createServer(createApp({ env, verifyGoogle: null, storeImage: imageStore(env) }));
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address() as { port: number };

const call = async (method: string, path: string, user?: Types.ObjectId, body?: unknown, raw?: string) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { ...(user ? { cookie: `ls_session=${jwt.sign({ sub: user.toString() }, BENCH_SECRET)}` } : {}), ...(body || raw ? { "content-type": "application/json" } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, never> | null };
};
const together = <T>(n: number, f: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));
const tally = (all: { status: number }[]) => all.reduce<Record<number, number>>((t, r) => ({ ...t, [r.status]: (t[r.status] ?? 0) + 1 }), {});
const add = (a: Record<number, number>, b: Record<number, number>) => {
  for (const [k, v] of Object.entries(b)) a[Number(k)] = (a[Number(k)] ?? 0) + v;
};

let n = 0;
const person = () => UserModel.create({ name: "Racer", email: `racer${++n}@bench.test`, username: `racer_${n}` });
const results: Record<string, unknown> = {};
/** Runs a race many times; `bad` is how many trials ended with wrong data or a server error. */
async function race(name: string, trial: () => Promise<{ statuses: Record<number, number>; wrong: boolean }>) {
  const statuses: Record<number, number> = {};
  let wrongData = 0;
  let trialsWith5xx = 0;
  for (let i = 0; i < TRIALS; i++) {
    const r = await trial();
    add(statuses, r.statuses);
    if (r.wrong) wrongData++;
    if (Object.keys(r.statuses).some((s) => Number(s) >= 500)) trialsWith5xx++;
  }
  results[name] = { trials: TRIALS, wrongData, trialsWith5xx, statuses };
  console.log(name.padEnd(46), JSON.stringify(results[name]));
}

await race("5 signups, same email", async () => {
  const email = `dup${++n}@bench.test`;
  const all = await together(5, () => call("POST", "/auth/signup", undefined, { name: "Dup", email, password: "password123" }));
  return { statuses: tally(all), wrong: (await UserModel.countDocuments({ email })) !== 1 };
});
await race("5 people claim one username", async () => {
  const people = await together(5, person);
  const username = `claim_${++n}`;
  const all = await together(5, (i) => call("PATCH", "/users/me", people[i]!._id, { username }));
  return { statuses: tally(all), wrong: (await UserModel.countDocuments({ username })) !== 1 };
});
await race("one person likes 10 times at once", async () => {
  const [a, b] = await together(2, person);
  const post = await PostModel.create({ author: a!._id, text: "x" });
  const all = await together(10, () => call("PUT", `/posts/${post.id}/like`, b!._id));
  const wrong = (await PostModel.findById(post.id))!.likeCount !== 1 || (await NotificationModel.countDocuments({ post: post._id })) !== 1;
  return { statuses: tally(all), wrong };
});
await race("10 mixed likes and unlikes by one person", async () => {
  const [a, b] = await together(2, person);
  const post = await PostModel.create({ author: a!._id, text: "x" });
  const all = await together(10, (i) => call(i % 2 ? "DELETE" : "PUT", `/posts/${post.id}/like`, b!._id));
  const rows = await LikeModel.countDocuments({ post: post._id });
  const wrong = (await PostModel.findById(post.id))!.likeCount !== rows || (await NotificationModel.countDocuments({ post: post._id })) !== rows;
  return { statuses: tally(all), wrong };
});
await race("one person follows 10 times at once", async () => {
  const [a, b] = await together(2, person);
  const all = await together(10, () => call("POST", `/users/${a!.username}/follow`, b!._id));
  const wrong = (await UserModel.findById(a!._id))!.followerCount !== 1 || (await FollowModel.countDocuments({ following: a!._id })) !== 1;
  return { statuses: tally(all), wrong };
});
await race("a comment is deleted 5 times at once", async () => {
  const a = await person();
  const post = await PostModel.create({ author: a._id, text: "x", commentCount: 3 });
  const [c] = await CommentModel.insertMany([1, 2, 3].map((i) => ({ post: post._id, author: a._id, text: `c${i}` })));
  const all = await together(5, () => call("DELETE", `/comments/${c!.id}`, a._id));
  return { statuses: tally(all), wrong: (await PostModel.findById(post.id))!.commentCount !== 2 };
});
await race("a post is deleted 5 times at once", async () => {
  const a = await person();
  const [post] = await PostModel.insertMany([1, 2, 3].map((i) => ({ author: a._id, text: `p${i}` })));
  await UserModel.updateOne({ _id: a._id }, { postCount: 3 });
  const all = await together(5, () => call("DELETE", `/posts/${post!.id}`, a._id));
  return { statuses: tally(all), wrong: (await UserModel.findById(a._id))!.postCount !== 2 };
});

// Deleting a thread of 200 replies while the site holds 60,000 other comments.
{
  const a = await person();
  const other = new Types.ObjectId();
  for (let k = 0; k < 6; k++)
    await CommentModel.collection.insertMany(Array.from({ length: 10_000 }, (_, i) => ({ post: new Types.ObjectId(), author: other, parent: i % 2 ? new Types.ObjectId() : null, text: "filler", createdAt: new Date(), updatedAt: new Date() })) as never);
  const times: number[] = [];
  for (let t = 0; t < 5; t++) {
    const post = await PostModel.create({ author: a._id, text: "x", commentCount: 200 });
    const ids = Array.from({ length: 200 }, () => new Types.ObjectId());
    await CommentModel.insertMany(ids.map((_id, i) => ({ _id, post: post._id, author: a._id, parent: i ? ids[Math.floor((i - 1) / 2)] : null, text: `r${i}` })));
    const t0 = performance.now();
    const r = await call("DELETE", `/comments/${ids[0]!.toString()}`, a._id);
    times.push(performance.now() - t0);
    if (r.status !== 200) throw new Error(`thread delete answered ${r.status}`);
  }
  times.sort((x, y) => x - y);
  results["delete a 200-comment thread, ms"] = { median: Math.round(times[2]!), min: Math.round(times[0]!), max: Math.round(times[4]!) };
  console.log("delete a 200-comment thread, ms", results["delete a 200-comment thread, ms"]);
}

// A post with more comments than one answer holds: does a new comment show up after a reload?
{
  const a = await person();
  const post = await PostModel.create({ author: a._id, text: "busy" });
  const old = Date.now() - 86_400_000;
  await CommentModel.insertMany(Array.from({ length: 600 }, (_, i) => ({ post: post._id, author: a._id, text: `c${i}`, createdAt: new Date(old + i) })));
  const mine = (await call("POST", `/posts/${post.id}/comments`, a._id, { text: "my new comment" })).body as unknown as { comment: { id: string } };
  const seen = new Set<string>();
  let cursor: string | null | undefined = "";
  while (cursor !== null && cursor !== undefined) {
    const res = (await call("GET", `/posts/${post.id}/comments${cursor ? `?cursor=${cursor}` : ""}`)).body as unknown as { items: { id: string }[]; nextCursor?: string | null };
    for (const c of res.items) seen.add(c.id);
    cursor = res.nextCursor;
  }
  results["601 comments: reachable by a reader"] = { reachable: seen.size, newCommentReachable: seen.has(mine.comment.id) };
  console.log("601 comments: reachable", results["601 comments: reachable by a reader"]);
}

// Odd input should be the sender's error (4xx), never ours (5xx).
const odd: Record<string, number> = {
  "body over 100 KB": (await call("POST", "/auth/login", undefined, { email: "a@b.co", password: "x".repeat(150_000) })).status,
  "broken JSON": (await call("POST", "/auth/login", undefined, undefined, "{oops")).status,
  "broken URL encoding": (await call("GET", "/users/%E0%A4%A")).status,
  "bad cursor": (await call("GET", "/posts?cursor=nonsense")).status,
};
await mongoose.disconnect();
const t0 = performance.now();
const health = await Promise.race([call("GET", "/health"), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
odd["health check with the database down"] = health?.status ?? 0;
results["odd input, status"] = odd;
console.log("odd input", odd, `health took ${Math.round(performance.now() - t0)} ms`);

mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/races-${label}.json`, import.meta.url), JSON.stringify({ label, at: new Date().toISOString(), results }, null, 2) + "\n");
server.closeAllConnections();
server.close();
await mongo.stop();
