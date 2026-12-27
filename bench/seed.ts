// Fills the local benchmark database. The same random seed gives the same data every time.
//   npm run bench:seed
import { rmSync } from "node:fs";
import mongoose, { Types } from "mongoose";
import { benchMongo, DATA_DIR } from "./db.js";
import { UserModel } from "../src/models/user.js";
import { PostModel } from "../src/models/post.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../src/models/social.js";
import { extractTags } from "../src/lib/tags.js";

export const SIZE = { users: 5_000, posts: 100_000, follows: 150_000, likes: 250_000, comments: 120_000, notifications: 100_000 };
const DAY = 86_400_000;

// mulberry32: a tiny seeded random generator.
let state = 20261225;
const rnd = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n: number) => Math.floor(rnd() * n);
/** Low numbers come up far more often, like popular people, words and tags do. */
const skewed = (n: number) => Math.floor(n * rnd() ** 3);

const SYLLABLES = ["ka", "lo", "mi", "ter", "san", "pro", "ne", "vu", "dal", "ri", "bex", "on", "cu", "fi", "gra", "hol"];
const word = (i: number) => SYLLABLES[i % 16]! + SYLLABLES[(i >> 4) % 16]! + SYLLABLES[(i >> 8) % 16]!;
const WORDS = ["react", "typescript", "mongodb", "coffee", "design", ...Array.from({ length: 3000 }, (_, i) => word(i))];
const TAGS = ["react", "typescript", "mongodb", "design", "ux", ...Array.from({ length: 495 }, (_, i) => word(i + 700))];
const oid = (kind: number, i: number) => new Types.ObjectId(kind.toString(16).padStart(8, "0") + i.toString(16).padStart(16, "0"));
export const userOid = (i: number) => oid(1, i);
export const postOid = (i: number) => oid(2, i);

/** Fixed people and posts the load test asks for. */
export const CAST = { reader: 4000, power: 4001, celebrity: 0, hotPost: SIZE.posts - 5, rareWord: "zyzzogeton" };

async function insert(model: mongoose.Model<never>, total: number, make: (i: number) => object | null) {
  for (let at = 0; at < total; at += 10_000) {
    const docs = [];
    for (let i = at; i < Math.min(total, at + 10_000); i++) {
      const d = make(i);
      if (d) docs.push(d);
    }
    if (docs.length) await model.collection.insertMany(docs as never, { ordered: false });
  }
}

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  const mongo = await benchMongo(true);
  await mongoose.connect(mongo.uri, { autoIndex: false });
  const t0 = performance.now();
  const now = Date.now();
  const stamp = (at: number) => ({ createdAt: new Date(at), updatedAt: new Date(at), __v: 0 });
  // Posts are spread evenly over 180 days, the newest a minute ago.
  const postTime = (i: number) => now - 60_000 - Math.floor(((SIZE.posts - 1 - i) / SIZE.posts) * 180 * DAY);

  const count = { followers: new Int32Array(SIZE.users), following: new Int32Array(SIZE.users), posts: new Int32Array(SIZE.users), likes: new Int32Array(SIZE.posts), comments: new Int32Array(SIZE.posts) };

  const authors = Array.from({ length: SIZE.posts }, () => skewed(SIZE.users));
  const pairs = new Set<number>();
  const follow = (a: number, b: number) => {
    if (a === b || pairs.has(a * SIZE.users + b)) return;
    pairs.add(a * SIZE.users + b);
    count.following[a]!++;
    count.followers[b]!++;
  };
  for (let i = 1; i <= 50; i++) follow(CAST.reader, i * 7);
  for (let i = 0; i < 1500; i++) follow(CAST.power, i * 3);
  while (pairs.size < SIZE.follows) {
    const a = int(SIZE.users);
    if (a !== CAST.reader && a !== CAST.power) follow(a, skewed(SIZE.users));
  }
  const likes = new Set<number>();
  while (likes.size < SIZE.likes) {
    const p = SIZE.posts - 1 - skewed(SIZE.posts);
    const key = p * SIZE.users + int(SIZE.users);
    if (likes.has(key)) continue;
    likes.add(key);
    count.likes[p]!++;
  }

  // Comments: 2,000 on one hot post, the rest spread out; about 40% reply to an earlier comment on the same post.
  const lastOn = new Map<number, number>();
  await insert(CommentModel as never, SIZE.comments, (i) => {
    const post = i < 2000 ? CAST.hotPost : SIZE.posts - 1 - skewed(SIZE.posts);
    const prev = lastOn.get(post);
    const parent = prev !== undefined && rnd() < 0.4 ? oid(3, prev) : null;
    if (!parent) lastOn.set(post, i);
    count.comments[post]!++;
    return { _id: oid(3, i), post: postOid(post), author: userOid(int(SIZE.users)), parent, text: `${WORDS[skewed(WORDS.length)]} ${WORDS[skewed(WORDS.length)]} comment ${i}`, ...stamp(Math.min(now, postTime(post) + (i < 2000 ? i * 20 : int(DAY)))) };
  });
  await insert(PostModel as never, SIZE.posts, (i) => {
    const words = Array.from({ length: 8 + int(30) }, () => WORDS[skewed(WORDS.length)]);
    if (i % 25_000 === 100) words.push(CAST.rareWord);
    const text = `${words.join(" ")}${rnd() < 0.6 ? ` #${TAGS[skewed(TAGS.length)]}` : ""}${rnd() < 0.3 ? ` #${TAGS[skewed(TAGS.length)]}` : ""}`;
    count.posts[authors[i]!]!++;
    return { _id: postOid(i), author: userOid(authors[i]!), text, imageUrl: null, tags: extractTags(text), likeCount: count.likes[i], commentCount: count.comments[i], editedAt: null, ...stamp(postTime(i)) };
  });
  await insert(UserModel as never, SIZE.users, (i) => ({
    _id: userOid(i), name: `${word(i % 997)} ${word((i * 7) % 3001)}`, email: `user${i}@bench.test`, username: `user_${i}`, passwordHash: null, googleId: null, avatarUrl: null,
    bio: "Seeded for load tests", followerCount: count.followers[i], followingCount: count.following[i], postCount: count.posts[i], ...stamp(now - 200 * DAY + i * 1000),
  }));
  const pairList = [...pairs];
  await insert(FollowModel as never, pairList.length, (i) => ({ follower: userOid(Math.floor(pairList[i]! / SIZE.users)), following: userOid(pairList[i]! % SIZE.users), ...stamp(now - int(180 * DAY)) }));
  const likeList = [...likes];
  await insert(LikeModel as never, likeList.length, (i) => ({ post: postOid(Math.floor(likeList[i]! / SIZE.users)), user: userOid(likeList[i]! % SIZE.users), ...stamp(now - int(DAY)) }));
  // Half of all notifications belong to one popular account.
  await insert(NotificationModel as never, SIZE.notifications, (i) => ({
    recipient: userOid(i % 2 ? CAST.celebrity : int(SIZE.users)), actor: userOid(int(SIZE.users)), type: "like", post: postOid(int(SIZE.posts)), comment: null, read: rnd() < 0.2, ...stamp(now - int(90 * DAY)),
  }));
  await mongoose.syncIndexes();
  console.log(`Seeded in ${((performance.now() - t0) / 1000).toFixed(1)} s:`, SIZE);
  await mongoose.disconnect();
  await mongo.stop();
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("bench/seed.ts")) await main();
