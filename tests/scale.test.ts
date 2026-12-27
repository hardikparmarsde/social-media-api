import { describe, expect, it } from "vitest";
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { signedIn, testApp } from "./helpers.js";
import { PostModel } from "../src/models/post.js";
import { UserModel } from "../src/models/user.js";
import { CommentModel, NotificationModel } from "../src/models/social.js";
import { backfillWords } from "../src/scripts/backfill-words.js";
import { searchWords } from "../src/lib/words.js";

/** How many documents MongoDB read while `work` ran. Counts don't change with the speed of the machine. */
async function docsRead(work: () => PromiseLike<unknown>) {
  const db = mongoose.connection.db!;
  const since = new Date();
  await db.command({ profile: 2 });
  await work();
  await db.command({ profile: 0 });
  const ops = await db.collection("system.profile").find({ ts: { $gte: since }, ns: { $not: /system\.profile/ } }).toArray();
  return { docs: ops.reduce((n, o) => n + ((o.docsExamined as number | undefined) ?? 0), 0), ops: ops.length };
}
const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000);

describe("work stays small when there is a lot of data", () => {
  it("search reads the matching posts, not every post", async () => {
    const { app } = testApp();
    const author = new Types.ObjectId();
    const texts = Array.from({ length: 2000 }, (_, i) => (i === 5 ? "a zebra appears" : `ordinary post ${i}`));
    await PostModel.insertMany(texts.map((text, i) => ({ author, text, words: searchWords(text), createdAt: at(i) })));
    let res!: request.Response;
    const { docs } = await docsRead(async () => (res = await request(app).get("/search?q=zebr")));
    expect(res.body.posts.map((p: { text: string }) => p.text)).toEqual(["a zebra appears"]);
    expect(docs).toBeLessThan(50);
  });

  it("a page of notifications reads about a page, not the whole inbox", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const me = (await UserModel.findOne({ username: "ann" }))!._id;
    await NotificationModel.insertMany(Array.from({ length: 2000 }, (_, i) => ({ recipient: me, actor: me, type: "follow", createdAt: at(i) })));
    const { docs } = await docsRead(() => ann.get("/notifications").expect(200));
    expect(docs).toBeLessThan(100);
  });

  it("deleting a long thread takes a fixed number of queries", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const me = (await UserModel.findOne({ username: "ann" }))!._id;
    const { id } = (await ann.post("/posts").send({ text: "busy" })).body.post;
    const ids = Array.from({ length: 150 }, () => new Types.ObjectId());
    await CommentModel.insertMany(ids.map((_id, i) => ({ _id, post: id, author: me, parent: i ? ids[i - 1] : null, text: `${i}` })));
    await PostModel.updateOne({ _id: id }, { commentCount: 150 });
    let res!: request.Response;
    const { ops } = await docsRead(async () => (res = await ann.delete(`/comments/${ids[0]!.toString()}`)));
    expect(res.body).toEqual({ deleted: 150 });
    expect(ops).toBeLessThan(10);
    expect((await PostModel.findById(id))!.commentCount).toBe(0);
  });

  it("every comment can be reached, page by page, with none repeated", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const { id } = (await ann.post("/posts").send({ text: "busy" })).body.post;
    // Many share the same millisecond, so the id has to break ties.
    await CommentModel.insertMany(Array.from({ length: 620 }, (_, i) => ({ post: id, author: new Types.ObjectId(), text: `${i}`, createdAt: at(Math.floor(i / 50)) })));
    const mine = (await ann.post(`/posts/${id}/comments`).send({ text: "the newest" })).body.comment.id;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await request(app).get(`/posts/${id}/comments?limit=100${cursor ? `&cursor=${cursor}` : ""}`).expect(200);
      seen.push(...res.body.items.map((c: { id: string }) => c.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(621);
    expect(new Set(seen).size).toBe(621);
    expect(seen.at(-1)).toBe(mine);
  });
});

describe("search words", () => {
  it("matches the start of any word, needs every word, and follows edits and renames", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann_lee", name: "Ann Lee" });
    const { id } = (await ann.post("/posts").send({ text: "Learning TypeScript generics" })).body.post;
    const found = async (q: string) => (await request(app).get(`/search?q=${encodeURIComponent(q)}`).expect(200)).body as { posts: unknown[]; users: unknown[] };
    expect((await found("typescr learn")).posts).toHaveLength(1);
    expect((await found("typescr cooking")).posts).toHaveLength(0);
    expect((await found("lee")).users).toHaveLength(1);
    await ann.patch(`/posts/${id}`).send({ text: "Now about cooking" }).expect(200);
    expect((await found("typescript")).posts).toHaveLength(0);
    expect((await found("cooking")).posts).toHaveLength(1);
    await ann.patch("/users/me").send({ name: "Zoe" }).expect(200);
    expect((await found("zoe")).users).toHaveLength(1);
    expect(await found("!!!")).toEqual({ users: [], posts: [] });
  });

  it("the backfill makes older posts and people findable and can run twice", async () => {
    const { app } = testApp();
    await PostModel.collection.insertOne({ author: new Types.ObjectId(), text: "An older giraffe post", tags: [], likeCount: 0, commentCount: 0, createdAt: at(0) } as never);
    await UserModel.collection.insertOne({ name: "Giraffe Fan", email: "g@example.com", username: "gfan" } as never);
    expect(await backfillWords()).toEqual({ posts: 1, users: 1 });
    expect(await backfillWords()).toEqual({ posts: 0, users: 0 });
    const res = await request(app).get("/search?q=giraffe").expect(200);
    expect([res.body.posts.length, res.body.users.length]).toEqual([1, 1]);
  });
});
