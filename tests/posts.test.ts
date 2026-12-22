import { describe, expect, it } from "vitest";
import request from "supertest";
import { signedIn, testApp } from "./helpers.js";

describe("posts", () => {
  it("creates a post with a photo and hashtags", async () => {
    const { app, stored } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const res = await ann
      .post("/posts")
      .field("text", "Shipping #React and #react with #Vite")
      .attach("image", Buffer.from("fake-png"), { filename: "pic.png", contentType: "image/png" })
      .expect(201);
    expect(res.body.post).toMatchObject({ text: "Shipping #React and #react with #Vite", tags: ["react", "vite"], imageUrl: stored[0], likeCount: 0, likedByMe: false });
    expect(res.body.post.author).toMatchObject({ username: "ann" });
    expect(res.body.post.author.email).toBeUndefined();
  });

  it("refuses empty posts, non-images and signed-out writes", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    await ann.post("/posts").send({ text: "   " }).expect(400);
    await ann.post("/posts").attach("image", Buffer.from("x"), { filename: "a.pdf", contentType: "application/pdf" }).expect(400);
    await request(app).post("/posts").send({ text: "hi" }).expect(401);
  });

  it("signs direct photo uploads and only accepts links to our own uploads", async () => {
    const { app } = testApp();
    await request(app).post("/images/sign").send({ folder: "posts" }).expect(401);
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const signed = await ann.post("/images/sign").send({ folder: "avatars" }).expect(200);
    expect(signed.body.direct).toMatchObject({ url: "https://upload.test", fields: { folder: "avatars" } });

    const ok = await ann.post("/posts").send({ text: "Big photo", imageUrl: "https://img.test/posts/big.jpg" }).expect(201);
    expect(ok.body.post.imageUrl).toBe("https://img.test/posts/big.jpg");
    await ann.post("/posts").send({ text: "x", imageUrl: "https://evil.example/posts/a.jpg" }).expect(400);
    await ann.post("/posts").send({ imageUrl: "https://img.test/avatars/a.jpg" }).expect(400);

    const me = await ann.post("/users/me/avatar").send({ imageUrl: "https://img.test/avatars/me.jpg" }).expect(200);
    expect(me.body.user.avatarUrl).toBe("https://img.test/avatars/me.jpg");
    await ann.post("/users/me/avatar").send({ imageUrl: "https://evil.example/me.jpg" }).expect(400);
  });

  it("only the author can edit or delete a post", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const { body } = await ann.post("/posts").send({ text: "mine" }).expect(201);
    await bob.patch(`/posts/${body.post.id}`).send({ text: "hacked" }).expect(403);
    await bob.delete(`/posts/${body.post.id}`).expect(403);
    const edited = await ann.patch(`/posts/${body.post.id}`).send({ text: "mine, edited #now" }).expect(200);
    expect(edited.body.post).toMatchObject({ text: "mine, edited #now", tags: ["now"], edited: true });
    await ann.delete(`/posts/${body.post.id}`).expect(204);
    await request(app).get(`/posts/${body.post.id}`).expect(404);
  });

  it("has no endpoint that deletes every post", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    await ann.post("/posts").send({ text: "still here" }).expect(201);
    await request(app).delete("/posts/deletePosts/").expect(401);
    await bob.delete("/posts/deletePosts/").expect(404);
    await bob.delete("/posts").expect(404);
    expect((await request(app).get("/posts")).body.items).toHaveLength(1);
  });

  it("pages through the feed with a cursor, newest first, without repeats", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    for (let i = 1; i <= 7; i++) await ann.post("/posts").send({ text: `post ${i}` }).expect(201);
    const first = await request(app).get("/posts?limit=3").expect(200);
    expect(first.body.items.map((p: { text: string }) => p.text)).toEqual(["post 7", "post 6", "post 5"]);
    const second = await request(app).get(`/posts?limit=3&cursor=${first.body.nextCursor}`).expect(200);
    const third = await request(app).get(`/posts?limit=3&cursor=${second.body.nextCursor}`).expect(200);
    expect(third.body.items.map((p: { text: string }) => p.text)).toEqual(["post 1"]);
    expect(third.body.nextCursor).toBeNull();
    await request(app).get("/posts?cursor=garbage").expect(400);
  });

  it("filters the feed by tag", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    await ann.post("/posts").send({ text: "about #react" });
    await ann.post("/posts").send({ text: "about #vue" });
    const res = await request(app).get("/posts?tag=react").expect(200);
    expect(res.body.items.map((p: { text: string }) => p.text)).toEqual(["about #react"]);
  });
});

describe("likes", () => {
  it("liking twice counts once, and unliking undoes it", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const { body } = await ann.post("/posts").send({ text: "like me" });
    await bob.put(`/posts/${body.post.id}/like`).expect(200);
    const twice = await bob.put(`/posts/${body.post.id}/like`).expect(200);
    expect(twice.body.post).toMatchObject({ likeCount: 1, likedByMe: true, edited: false });
    const seenByAnn = await ann.get(`/posts/${body.post.id}`);
    expect(seenByAnn.body.post).toMatchObject({ likeCount: 1, likedByMe: false });
    const undone = await bob.delete(`/posts/${body.post.id}/like`).expect(200);
    expect(undone.body.post).toMatchObject({ likeCount: 0, likedByMe: false });
  });
});

describe("comments", () => {
  it("threads replies and deletes a comment with its replies", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const carl = await signedIn(app, { email: "carl@example.com", username: "carl" });
    const { body } = await ann.post("/posts").send({ text: "discuss" });
    const top = await bob.post(`/posts/${body.post.id}/comments`).send({ text: "first" }).expect(201);
    await carl.post(`/posts/${body.post.id}/comments`).send({ text: "reply", parentId: top.body.comment.id }).expect(201);
    expect((await request(app).get(`/posts/${body.post.id}`)).body.post.commentCount).toBe(2);

    await carl.delete(`/comments/${top.body.comment.id}`).expect(403);
    const del = await bob.delete(`/comments/${top.body.comment.id}`).expect(200);
    expect(del.body.deleted).toBe(2);
    const list = await request(app).get(`/posts/${body.post.id}/comments`).expect(200);
    expect(list.body.items).toEqual([]);
    expect((await request(app).get(`/posts/${body.post.id}`)).body.post.commentCount).toBe(0);
  });

  it("the post's author can remove anyone's comment", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const { body } = await ann.post("/posts").send({ text: "my post" });
    const c = await bob.post(`/posts/${body.post.id}/comments`).send({ text: "spam" });
    await ann.delete(`/comments/${c.body.comment.id}`).expect(200);
  });
});
