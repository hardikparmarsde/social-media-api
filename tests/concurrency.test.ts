import { describe, expect, it } from "vitest";
import request from "supertest";
import { fakeGoogleToken, signedIn, testApp } from "./helpers.js";
import { UserModel } from "../src/models/user.js";
import { PostModel } from "../src/models/post.js";
import { CommentModel, LikeModel, NotificationModel } from "../src/models/social.js";

const together = <T>(n: number, f: (i: number) => PromiseLike<T>) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));
const statuses = (all: { status: number }[]) => all.map((r) => r.status).sort();

describe("requests that arrive at the same moment", () => {
  it("one email signs up once; the others hear that it's taken", async () => {
    const { app } = testApp();
    const all = await together(5, () => request(app).post("/auth/signup").send({ name: "Ann", email: "ann@example.com", password: "password123" }));
    expect(statuses(all)).toEqual([201, 409, 409, 409, 409]);
    expect(all.find((r) => r.status === 409)!.body.error.message).toMatch(/already exists/);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("one username goes to one person, and the others see it next to the field", async () => {
    const { app } = testApp();
    const people = await together(4, (i) => signedIn(app, { email: `p${i}@example.com` }));
    const all = await together(4, (i) => people[i]!.patch("/users/me").send({ username: "same" }));
    expect(statuses(all)).toEqual([200, 409, 409, 409]);
    expect(all.find((r) => r.status === 409)!.body.error.details.fields.username).toBe("That username is taken");
  });

  it("two first Google sign-ins make one account and both succeed", async () => {
    const { app } = testApp();
    const all = await together(4, () => request(app).post("/auth/google").send({ credential: fakeGoogleToken() }));
    expect(statuses(all)).toEqual([200, 200, 200, 200]);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("ten likes from one person count once", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const bob = await signedIn(app, { email: "bob@example.com", username: "bob" });
    const { id } = (await ann.post("/posts").send({ text: "hi" })).body.post;
    await together(10, () => bob.put(`/posts/${id}/like`));
    expect((await PostModel.findById(id))!.likeCount).toBe(1);
    expect(await LikeModel.countDocuments()).toBe(1);
    expect(await NotificationModel.countDocuments()).toBe(1);
  });

  it("deleting a comment or a post five times lowers the count once", async () => {
    const { app } = testApp();
    const ann = await signedIn(app, { email: "ann@example.com", username: "ann" });
    const { id } = (await ann.post("/posts").send({ text: "one" })).body.post;
    await ann.post("/posts").send({ text: "two" });
    const first = (await ann.post(`/posts/${id}/comments`).send({ text: "a" })).body.comment.id;
    await ann.post(`/posts/${id}/comments`).send({ text: "b" });
    await together(5, () => ann.delete(`/comments/${first}`));
    expect((await PostModel.findById(id))!.commentCount).toBe(1);
    await together(5, () => ann.delete(`/posts/${id}`));
    expect((await ann.get("/auth/me")).body.user.postCount).toBe(1);
    expect(await CommentModel.countDocuments()).toBe(0);
  });
});
