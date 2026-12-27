// Load tests the local API on the seeded data and saves the numbers.
//   npm run bench:load -- before     → bench/results/before.json
// Each scenario: 10 clients that send the next request as soon as the last one is answered,
// 3 rounds of 1.5 s after a short warm-up. We report the median round.
import { execSync, fork } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { benchMongo, BENCH_SECRET, seeded } from "./db.js";
import { CAST, postOid, SIZE, userOid } from "./seed.js";

const label = process.argv[2] ?? "run";
const only = process.argv[3];
const CLIENTS = 10;
const ROUNDS = 3;
const ROUND_MS = 1500;

const cookie = (user: number) => `ls_session=${jwt.sign({ sub: userOid(user).toString() }, BENCH_SECRET)}`;
const reader = cookie(CAST.reader);
const power = cookie(CAST.power);
const celebrity = cookie(CAST.celebrity);
const deepCursor = Buffer.from(`${new Date(Date.now() - 150 * 86_400_000).toISOString()}|${postOid(0)}`).toString("base64url");

const scenarios: Record<string, { path: string; cookie?: string }> = {
  "feed, first page": { path: "/posts?limit=10", cookie: reader },
  "feed, 150 days deep": { path: `/posts?limit=10&cursor=${deepCursor}`, cookie: reader },
  "following feed, follows 50": { path: "/posts?feed=following&limit=10", cookie: reader },
  "following feed, follows 1,500": { path: "/posts?feed=following&limit=10", cookie: power },
  "following feed, 1,500, deep": { path: `/posts?feed=following&limit=10&cursor=${deepCursor}`, cookie: power },
  "tag feed": { path: "/posts?tag=react&limit=10", cookie: reader },
  "search, common word": { path: "/search?q=coffee", cookie: reader },
  "search, rare word": { path: `/search?q=${CAST.rareWord}`, cookie: reader },
  "trending tags": { path: "/search/trending-tags" },
  "who to follow": { path: "/users/suggestions", cookie: reader },
  "notifications, 50k": { path: "/notifications", cookie: celebrity },
  "unread count, 40k unread": { path: "/notifications/unread-count", cookie: celebrity },
  "comments on a 2,000-comment post": { path: `/posts/${postOid(CAST.hotPost)}/comments` },
};

const get = (port: number, agent: http.Agent, from: string, s: { path: string; cookie?: string }) =>
  new Promise<{ status: number; bytes: number }>((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", localAddress: from, port, agent, path: s.path, headers: s.cookie ? { cookie: s.cookie } : {} }, (res) => {
      let bytes = 0;
      res.on("data", (c: Buffer) => (bytes += c.length));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, bytes }));
    });
    req.on("error", reject);
  });

/** One round of closed-loop load. */
async function round(port: number, s: { path: string; cookie?: string }, ms: number, net: number) {
  const times: number[] = [];
  let errors = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: CLIENTS }, async (_, c) => {
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      // Every client has its own loopback address, so the per-address rate limit sees ten people, not one.
      const from = `127.0.${net}.${c + 1}`;
      while (performance.now() - start < ms) {
        const t = performance.now();
        const { status } = await get(port, agent, from, s);
        times.push(performance.now() - t);
        if (status !== 200) errors++;
      }
      agent.destroy();
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  times.sort((a, b) => a - b);
  const pct = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))]!;
  return { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), rps: times.length / seconds, requests: times.length, errors };
}

if (!seeded()) throw new Error("No data yet. Run `npm run bench:seed` first.");
const mongo = await benchMongo(true);
const child = fork(new URL("./server.ts", import.meta.url), [mongo.uri], { execArgv: ["--import", "tsx"] });
const port = await new Promise<number>((resolve, reject) => {
  child.once("message", (m: { port: number }) => resolve(m.port));
  child.once("exit", (code) => reject(new Error(`server exited (${code})`)));
});
const admin = await mongoose.createConnection(mongo.uri).asPromise();
const db = admin.db!;
const once = new http.Agent();

const results: Record<string, object> = {};
let net = 1;
for (const [name, s] of Object.entries(scenarios)) {
  if (only && !name.includes(only)) continue;
  // How much work the database does for one request. Unlike time, this doesn't depend on the machine.
  await db.command({ profile: 2 });
  const since = new Date();
  const first = await get(port, once, "127.0.0.1", s);
  await db.command({ profile: 0 });
  const ops = await db.collection("system.profile").find({ ts: { $gte: since }, ns: { $not: /system\.profile/ } }).toArray();
  const docsExamined = ops.reduce((n, o) => n + ((o.docsExamined as number) ?? 0), 0);
  const keysExamined = ops.reduce((n, o) => n + ((o.keysExamined as number) ?? 0), 0);

  await round(port, s, 500, net++);
  const rounds = [];
  for (let i = 0; i < ROUNDS; i++) rounds.push(await round(port, s, ROUND_MS, net++));
  const mid = rounds.sort((a, b) => a.p95 - b.p95)[1]!;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const row = {
    p50: r1(mid.p50), p95: r1(mid.p95), p99: r1(mid.p99), rps: r1(mid.rps), docsExamined, keysExamined, bytes: first.bytes,
    requests: rounds.reduce((n, r) => n + r.requests, 0), errors: rounds.reduce((n, r) => n + r.errors, 0), p95Range: [r1(rounds[0]!.p95), r1(rounds[2]!.p95)],
  };
  results[name] = row;
  console.log(name.padEnd(34), JSON.stringify(row));
}
if (!only) {
  mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
  const machine = `${os.cpus()[0]?.model.trim()}, ${Math.round(os.totalmem() / 2 ** 30)} GB, Node ${process.version}`;
  // A laptop on battery can be 3x slower. Only compare runs made in the same power state, back to back.
  const power = process.platform === "win32" ? (execSync('powershell -NoProfile -Command "(Get-CimInstance Win32_Battery).BatteryStatus"').toString().trim() === "1" ? "battery" : "mains") : "unknown";
  writeFileSync(new URL(`./results/${label}.json`, import.meta.url), JSON.stringify({ label, at: new Date().toISOString(), machine, power, clients: CLIENTS, data: SIZE, results }, null, 2) + "\n");
}
child.removeAllListeners("exit");
child.kill();
await admin.close();
await mongo.stop();
