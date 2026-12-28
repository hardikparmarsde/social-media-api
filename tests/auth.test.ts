import { describe, expect, it } from "vitest";
import request from "supertest";
import { fakeGoogleToken, signedIn, testApp } from "./helpers.js";
import { UserModel } from "../src/models/user.js";

describe("email sign-up and sign-in", () => {
  it("signs up, keeps the session in an httpOnly cookie, and never returns the password", async () => {
    const { app } = testApp();
    const res = await request(app).post("/auth/signup").send({ name: "Ann", email: "ANN@example.com", password: "password123" }).expect(201);
    expect(res.body.user).toMatchObject({ name: "Ann", email: "ann@example.com", needsOnboarding: true });
    expect(JSON.stringify(res.body)).not.toMatch(/password123|passwordHash|\$2[aby]\$/);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/ls_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const stored = await UserModel.findOne({ email: "ann@example.com" }).select("+passwordHash").lean();
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it("rejects bad input with a message per field", async () => {
    const { app } = testApp();
    const res = await request(app).post("/auth/signup").send({ name: "", email: "nope", password: "short" }).expect(400);
    expect(Object.keys(res.body.error.details.fields).sort()).toEqual(["email", "name", "password"]);
  });

  it("refuses a second account with the same email", async () => {
    const { app } = testApp();
    await signedIn(app, { email: "dup@example.com" });
    await request(app).post("/auth/signup").send({ name: "X", email: "dup@example.com", password: "password123" }).expect(409);
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const { app } = testApp();
    await signedIn(app, { email: "me@example.com" });
    const wrong = await request(app).post("/auth/login").send({ email: "me@example.com", password: "wrong-password" }).expect(401);
    const unknown = await request(app).post("/auth/login").send({ email: "nobody@example.com", password: "wrong-password" }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    await request(app).post("/auth/login").send({ email: "me@example.com", password: "password123" }).expect(200);
  });

  it("/auth/me needs a session, and logout ends it", async () => {
    const { app } = testApp();
    await request(app).get("/auth/me").expect(401);
    const agent = await signedIn(app, { email: "me@example.com" });
    await agent.get("/auth/me").expect(200);
    await agent.post("/auth/logout").expect(204);
    await agent.get("/auth/me").expect(401);
  });

  it("ignores a forged session cookie", async () => {
    const { app } = testApp();
    await request(app).get("/auth/me").set("Cookie", "ls_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.").expect(401);
  });
});

describe("Google sign-in", () => {
  it("creates an account from a Google profile, which then picks a username", async () => {
    const { app } = testApp();
    const agent = request.agent(app);
    const res = await agent.post("/auth/google").send({ credential: fakeGoogleToken() }).expect(200);
    expect(res.body.user).toMatchObject({ name: "Gia Google", email: "g@example.com", avatarUrl: "https://example.com/g.png", hasGoogle: true, needsOnboarding: true });
    await agent.patch("/users/me").send({ username: "gia" }).expect(200);
    const again = await request(app).post("/auth/google").send({ credential: fakeGoogleToken() }).expect(200);
    expect(again.body.user).toMatchObject({ username: "gia", needsOnboarding: false });
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("links Google to an existing email account only when Google verified the email", async () => {
    const { app } = testApp();
    await signedIn(app, { email: "g@example.com" });
    await request(app).post("/auth/google").send({ credential: fakeGoogleToken({ emailVerified: false }) }).expect(409);
    const res = await request(app).post("/auth/google").send({ credential: fakeGoogleToken() }).expect(200);
    expect(res.body.user.hasGoogle).toBe(true);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("rejects a token Google doesn't accept", async () => {
    const { app } = testApp();
    await request(app).post("/auth/google").send({ credential: "bad-token-xyz" }).expect(401);
  });

  it("tells a Google-only account to use Google instead of a password", async () => {
    const { app } = testApp();
    await request(app).post("/auth/google").send({ credential: fakeGoogleToken() }).expect(200);
    const res = await request(app).post("/auth/login").send({ email: "g@example.com", password: "anything1" }).expect(401);
    expect(res.body.error.message).toMatch(/Google/);
  });
});

describe("settings", () => {
  it("refuses a whole CLOUDINARY_URL pasted as the cloud name, so the secret is never sent to browsers", async () => {
    const { loadEnv } = await import("../src/env.js");
    const base = { NODE_ENV: "test", JWT_SECRET: "x".repeat(40) };
    expect(() => loadEnv({ ...base, CLOUDINARY_CLOUD_NAME: "CLOUDINARY_URL=cloudinary://1:secret@demo" })).toThrow(/cloud name/);
    expect(loadEnv({ ...base, CLOUDINARY_CLOUD_NAME: "demo-cloud" }).CLOUDINARY_CLOUD_NAME).toBe("demo-cloud");
  });
});
