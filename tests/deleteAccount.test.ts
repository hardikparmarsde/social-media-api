import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { fakeGoogleToken, signedIn, testApp } from "./helpers.js";
import { loadEnv } from "../src/env.js";
import { imageStore } from "../src/lib/uploads.js";
import { UserModel } from "../src/models/user.js";
import { PostModel } from "../src/models/post.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../src/models/social.js";

const password = "password123";

/** Ann and Bob each have a post, and each likes, comments on and follows the other. */
async function annAndBob() {
  const t = testApp();
  const ann = await signedIn(t.app, { email: "ann@example.com", username: "ann" });
  const bob = await signedIn(t.app, { email: "bob@example.com", username: "bob" });
  const annPost = (await ann.post("/posts").send({ text: "ann", imageUrl: "https://img.test/posts/ann.jpg" }).expect(201)).body.post.id;
  const bobPost = (await bob.post("/posts").send({ text: "bob", imageUrl: "https://img.test/posts/bob.jpg" }).expect(201)).body.post.id;
  await ann.post("/users/me/avatar").send({ imageUrl: "https://img.test/avatars/ann.jpg" }).expect(200);
  for (const [who, post, other] of [[ann, bobPost, "bob"], [bob, annPost, "ann"]] as const) {
    await who.put(`/posts/${post}/like`).expect(200);
    await who.post(`/users/${other}/follow`).expect(200);
    await who.post(`/posts/${post}/comments`).send({ text: "hello" }).expect(201);
  }
  // On Bob's post: a comment by Bob that stays, and a reply by Bob under Ann's comment that goes.
  await bob.post(`/posts/${bobPost}/comments`).send({ text: "stays" }).expect(201);
  const annComment = (await CommentModel.findOne({ post: bobPost, text: "hello" }))!.id;
  await bob.post(`/posts/${bobPost}/comments`).send({ text: "reply", parentId: annComment }).expect(201);
  return { ...t, ann, bob, annPost, bobPost };
}

describe("deleting an account", () => {
  it("removes everything of theirs, keeps everyone else's, and corrects the counts", async () => {
    const { app, removed, ann, bob, annPost, bobPost } = await annAndBob();
    const id = (await ann.get("/auth/me")).body.user.id;
    const res = await ann.post("/users/me/delete").send({ password }).expect(204);
    expect(String(res.headers["set-cookie"])).toMatch(/ls_session=;/);

    await request(app).get("/users/ann").expect(404);
    await request(app).get(`/posts/${annPost}`).expect(404);
    expect(removed.sort()).toEqual(["https://img.test/avatars/ann.jpg", "https://img.test/posts/ann.jpg"]);
    expect(await PostModel.countDocuments({ author: id })).toBe(0);
    expect(await LikeModel.countDocuments()).toBe(0);
    expect(await FollowModel.countDocuments()).toBe(0);
    expect(await NotificationModel.countDocuments()).toBe(0);
    expect((await CommentModel.find().lean()).map((c) => c.text)).toEqual(["stays"]);

    expect((await bob.get(`/posts/${bobPost}`)).body.post).toMatchObject({ likeCount: 0, commentCount: 1 });
    expect((await bob.get("/auth/me")).body.user).toMatchObject({ followerCount: 0, followingCount: 0, postCount: 1 });
    // The email is free again.
    await signedIn(app, { email: "ann@example.com", username: "ann" });
  });

  it("asks for the right password, and doesn't touch the account without it", async () => {
    const { app } = testApp();
    await request(app).post("/users/me/delete").send({ password }).expect(401);
    const ann = await signedIn(app, { email: "ann@example.com" });
    await ann.post("/users/me/delete").send({}).expect(403);
    const res = await ann.post("/users/me/delete").send({ password: "wrong", credential: fakeGoogleToken() }).expect(403);
    expect(res.body.error.details.fields.password).toBe("Wrong password");
    expect((await ann.get("/auth/me").expect(200)).body.user.hasPassword).toBe(true);
  });

  it("limits password guesses", async () => {
    const { app } = testApp({ limits: true });
    const ann = await signedIn(app, { email: "ann@example.com" });
    for (let i = 0; i < 10; i++) await ann.post("/users/me/delete").send({ password: "wrong" }).expect(403);
    await ann.post("/users/me/delete").send({ password }).expect(429);
  });

  it("asks a Google-only account to confirm with the same Google account", async () => {
    const { app } = testApp();
    const gia = request.agent(app);
    const { body } = await gia.post("/auth/google").send({ credential: fakeGoogleToken() }).expect(200);
    expect(body.user.hasPassword).toBe(false);
    await gia.post("/users/me/delete").send({ password: "anything" }).expect(403);
    await gia.post("/users/me/delete").send({ credential: "bad-token-xyz" }).expect(403);
    await gia.post("/users/me/delete").send({ credential: fakeGoogleToken({ googleId: "someone-else" }) }).expect(403);
    await gia.post("/users/me/delete").send({ credential: fakeGoogleToken() }).expect(204);
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it("keeps the shared demo account", async () => {
    const { app } = testApp();
    const demo = await signedIn(app, { email: "demo@linksphere.dev" });
    await demo.post("/users/me/delete").send({ password }).expect(403);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("a session left on another device can't post, like or follow", async () => {
    const { app, ann, bob, bobPost } = await annAndBob();
    const phone = request.agent(app);
    await phone.post("/auth/login").send({ email: "ann@example.com", password }).expect(200);
    await ann.post("/users/me/delete").send({ password }).expect(204);
    await phone.post("/posts").send({ text: "ghost" }).expect(401);
    await phone.put(`/posts/${bobPost}/like`).expect(401);
    await phone.post("/users/bob/follow").expect(401);
    await phone.get("/auth/me").expect(401);
    expect((await bob.get("/users/bob")).body.user.followerCount).toBe(0);
  });

  it("can be tried again after a failure, and two at once count once", async () => {
    const { ann, bob, bobPost } = await annAndBob();
    vi.spyOn(LikeModel, "find").mockImplementationOnce(() => {
      throw new Error("database hiccup");
    });
    // The first find on likes is made while cleaning up Ann's likes.
    await ann.post("/users/me/delete").send({ password }).expect(500);
    await ann.get("/auth/me").expect(200);
    const both = await Promise.all([1, 2].map(() => ann.post("/users/me/delete").send({ password })));
    expect(both.filter((r) => r.status === 204)).toHaveLength(1);
    expect((await bob.get(`/posts/${bobPost}`)).body.post).toMatchObject({ likeCount: 0, commentCount: 1 });
    expect((await bob.get("/auth/me")).body.user).toMatchObject({ followerCount: 0, followingCount: 0 });
  });
});

describe("stored photos", () => {
  it("go away with the post, or when the profile photo is replaced", async () => {
    const { app, removed } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const { id } = (await ann.post("/posts").send({ imageUrl: "https://img.test/posts/a.jpg" })).body.post;
    await ann.post("/users/me/avatar").send({ imageUrl: "https://img.test/avatars/1.jpg" }).expect(200);
    await ann.post("/users/me/avatar").send({ imageUrl: "https://img.test/avatars/2.jpg" }).expect(200);
    await ann.delete(`/posts/${id}`).expect(204);
    expect(removed).toEqual(["https://img.test/avatars/1.jpg", "https://img.test/posts/a.jpg"]);
  });

  it("can only be used by the person who uploaded them", () => {
    const store = imageStore(
      loadEnv({ NODE_ENV: "test", JWT_SECRET: "x".repeat(40), CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "1", CLOUDINARY_API_SECRET: "s" }),
    );
    const { public_id, folder } = store.direct("posts", "ann")!.fields;
    const url = `https://res.cloudinary.com/demo/image/upload/v12/${folder}/${public_id}.jpg`;
    expect(store.owns(url, "posts", "ann")).toBe(true);
    expect(store.owns(url, "posts", "bob")).toBe(false);
    expect(store.owns(url, "avatars", "ann")).toBe(false);
    for (const bad of [url.replace("/v12/", "/w_10/v12/"), `${url}?x=1`, `https://evil.example/${url}`, url.replace(".jpg", ".svg")]) {
      expect(store.owns(bad, "posts", "ann")).toBe(false);
    }
  });
});
