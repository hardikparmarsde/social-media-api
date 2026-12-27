import { describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { signedIn, testApp } from "./helpers.js";
import { UserModel } from "../src/models/user.js";
import { remember } from "../src/lib/cache.js";

const readLogs = () => {
  const lines: string[] = [];
  return { lines, logStream: { write: (l: string) => void lines.push(l) } };
};

describe("rate limits", () => {
  it("opening the app many times doesn't use up sign-in attempts", async () => {
    const { app } = testApp({ limits: true });
    const ann = await signedIn(app, { email: "ann@example.com" });
    for (let i = 0; i < 40; i++) await ann.get("/auth/me").expect(200);
  });

  it("stops password guessing on one account, even across two copies of the API", async () => {
    const copies = [testApp({ limits: true }).app, testApp({ limits: true }).app];
    const guess = (i: number, email: string) => request(copies[i % 2]!).post("/auth/login").send({ email, password: "wrong" });
    for (let i = 0; i < 10; i++) expect((await guess(i, "ann@example.com")).status).toBe(401);
    expect((await guess(0, "ann@example.com")).status).toBe(429);
    expect((await guess(1, "ANN@example.com")).status).toBe(429);
    // Someone else at the same address can still sign in.
    expect((await guess(0, "bob@example.com")).status).toBe(401);
  });
});

describe("logs and errors", () => {
  it("never logs the session, and gives an id that leads from the answer to the log line", async () => {
    const { lines, logStream } = readLogs();
    const { app } = testApp({ logStream });
    const ann = await signedIn(app, { email: "ann@example.com" });
    const secret = "s3cret-cookie-value";
    vi.spyOn(UserModel, "findById").mockRejectedValueOnce(new Error("boom"));
    const res = await ann.get("/auth/me").expect(500);
    await request(app).get("/nope?token=in-the-address").set("Cookie", `ls_session=${secret}`).expect(404);
    const text = lines.join("");
    expect(text).not.toContain(secret);
    expect(text).not.toContain("in-the-address");
    expect(text).not.toMatch(/ls_session|eyJ/);
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
    expect(lines.some((l) => l.includes(res.body.error.requestId) && l.includes("boom"))).toBe(true);
  });

  it("blames the sender for bad requests, not the server", async () => {
    const { app } = testApp();
    await request(app).post("/auth/login").send({ email: "a@b.co", password: "x".repeat(150_000) }).expect(413);
    await request(app).get("/users/%E0%A4%A").expect(400);
  });

  it("records browser crashes and refuses oversized reports", async () => {
    const { lines, logStream } = readLogs();
    const { app } = testApp({ logStream });
    await request(app).post("/client-errors").send({ message: "x is undefined", path: "/p/1" }).expect(204);
    expect(lines.join("")).toContain("x is undefined");
    await request(app).post("/client-errors").send({ message: "x".repeat(600), path: "/" }).expect(400);
  });

  it("health says 503 when the database is down", async () => {
    const { app } = testApp();
    await request(app).get("/health").expect(200, { ok: true, db: "up" });
    vi.spyOn(mongoose.connection.db!, "command").mockRejectedValueOnce(new Error("down"));
    await request(app).get("/health").expect(503, { ok: false, db: "down" });
  });
});

describe("remember", () => {
  it("shares one load between callers, reloads later, and forgets failures", async () => {
    let calls = 0;
    const get = remember(20, async () => ++calls);
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
    await new Promise((r) => setTimeout(r, 30));
    expect(await get()).toBe(2);
    let tries = 0;
    const flaky = remember(60_000, async () => {
      if (++tries === 1) throw new Error("first try fails");
      return "ok";
    });
    await expect(flaky()).rejects.toThrow("first try fails");
    expect(await flaky()).toBe("ok");
  });
});
