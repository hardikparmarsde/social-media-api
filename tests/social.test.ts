import { describe, expect, it } from "vitest";
import request from "supertest";
import { signedIn, testApp } from "./helpers.js";

describe("profiles and usernames", () => {
  it("checks usernames and refuses taken or reserved ones", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    expect((await request(app).get("/users/check-username?username=ann")).body.available).toBe(false);
    expect((await request(app).get("/users/check-username?username=settings")).body.available).toBe(false);
    expect((await request(app).get("/users/check-username?username=Fresh_1")).body.available).toBe(true);
    const bob = await signedIn(app, { email: "bob@example.com" });
    await bob.patch("/users/me").send({ username: "ANN" }).expect(409);
    await bob.patch("/users/me").send({ username: "no spaces" }).expect(400);
    await ann.patch("/users/me").send({ bio: "x".repeat(161) }).expect(400);
  });

  it("shows a public profile without the email", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann", name: "Ann Lee" });
    await ann.patch("/users/me").send({ bio: "Hi there" }).expect(200);
    await ann.post("/posts").send({ text: "one" });
    const res = await request(app).get("/users/ANN").expect(200);
    expect(res.body.user).toMatchObject({ username: "ann", name: "Ann Lee", bio: "Hi there", postCount: 1, isFollowing: null });
    expect(res.body.user.email).toBeUndefined();
    await request(app).get("/users/nobody").expect(404);
  });

  it("suggests username ideas from the name", async () => {
    const { app } = testApp();
    await signedIn(app, { email: "x@example.com", username: "hardikparmar" });
    const me = await signedIn(app, { email: "me@example.com", name: "Hardik Parmar" });
    const res = await me.get("/users/username-ideas").expect(200);
    expect(res.body.ideas).not.toContain("hardikparmar");
    expect(res.body.ideas).toContain("hardik_parmar");
  });
});

describe("following", () => {
  it("follows once, counts both sides, and fills the following feed", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const carl = await signedIn(app, { email: "carl@example.com", username: "carl" });
    await bob.post("/posts").send({ text: "from bob" });
    await carl.post("/posts").send({ text: "from carl" });

    await ann.post("/users/bob/follow").expect(200);
    const twice = await ann.post("/users/bob/follow").expect(200);
    expect(twice.body.user).toMatchObject({ followerCount: 1, isFollowing: true });
    expect((await ann.get("/auth/me")).body.user.followingCount).toBe(1);
    await ann.post("/users/ann/follow").expect(400);

    const feed = await ann.get("/posts?feed=following").expect(200);
    expect(feed.body.items.map((p: { text: string }) => p.text)).toEqual(["from bob"]);
    await request(app).get("/posts?feed=following").expect(401);

    const followers = await request(app).get("/users/bob/followers").expect(200);
    expect(followers.body.items.map((u: { username: string }) => u.username)).toEqual(["ann"]);

    await ann.delete("/users/bob/follow").expect(200);
    expect((await request(app).get("/users/bob")).body.user.followerCount).toBe(0);
  });
});

describe("notifications", () => {
  it("tells people about likes, comments, replies and follows, but not their own actions", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const carl = await signedIn(app, { email: "carl@example.com", username: "carl" });
    const { body } = await ann.post("/posts").send({ text: "hello" });
    await ann.put(`/posts/${body.post.id}/like`);
    await bob.put(`/posts/${body.post.id}/like`);
    const c = await bob.post(`/posts/${body.post.id}/comments`).send({ text: "nice" });
    await carl.post(`/posts/${body.post.id}/comments`).send({ text: "agreed", parentId: c.body.comment.id });
    await carl.post("/users/ann/follow");

    expect((await ann.get("/notifications/unread-count")).body.count).toBe(4);
    const list = await ann.get("/notifications").expect(200);
    expect(list.body.items.map((n: { type: string; actor: { username: string } }) => `${n.type}:${n.actor.username}`)).toEqual([
      "follow:carl",
      "comment:carl",
      "comment:bob",
      "like:bob",
    ]);
    expect((await bob.get("/notifications")).body.items.map((n: { type: string }) => n.type)).toEqual(["reply"]);

    await bob.delete(`/posts/${body.post.id}/like`);
    expect((await ann.get("/notifications/unread-count")).body.count).toBe(3);
    await ann.post("/notifications/read").expect(204);
    expect((await ann.get("/notifications/unread-count")).body.count).toBe(0);
    await request(app).get("/notifications").expect(401);
  });
});

describe("search", () => {
  it("finds people and posts, and #tags only match tags", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann", name: "Ann Typescript" });
    await ann.post("/posts").send({ text: "I love #typescript" });
    await ann.post("/posts").send({ text: "typescript without a tag" });
    const res = await request(app).get("/search?q=typescript").expect(200);
    expect(res.body.users.map((u: { username: string }) => u.username)).toEqual(["ann"]);
    expect(res.body.posts).toHaveLength(2);
    const tagged = await request(app).get("/search?q=%23typescript").expect(200);
    expect(tagged.body.posts.map((p: { text: string }) => p.text)).toEqual(["I love #typescript"]);
    await request(app).get("/search?q=(((").expect(200);
  });
});
