import bcrypt from "bcryptjs";
import mongoose, { type Connection } from "mongoose";
import { UserModel } from "../models/user.js";
import { PostModel } from "../models/post.js";
import { CommentModel, FollowModel, LikeModel, NotificationModel } from "../models/social.js";
import { extractTags } from "../lib/tags.js";
import { searchWords } from "../lib/words.js";

const PEOPLE = [
  { name: "Demo User", username: "demo", email: "demo@linksphere.dev", bio: "Trying out LinkSphere. Say hi!" },
  { name: "Aisha Khan", username: "aisha", email: "aisha@linksphere.dev", bio: "Frontend dev. CSS is my love language." },
  { name: "Marco Rossi", username: "marco", email: "marco@linksphere.dev", bio: "Backend, databases and good coffee." },
  { name: "Priya Shah", username: "priya", email: "priya@linksphere.dev", bio: "Design systems and accessibility." },
  { name: "Leo Park", username: "leo", email: "leo@linksphere.dev", bio: "Weekend hiker, weekday TypeScript." },
];

const POSTS: Array<[string, string, string | null]> = [
  ["aisha", "Finally moved our app from Create React App to Vite. Dev server starts in under a second now. #react #vite", null],
  ["marco", "Cursor pagination beats skip/limit once your table gets big: no skipped or repeated rows when new posts arrive. #backend #mongodb", null],
  ["priya", "Reminder: a button needs a visible focus ring. Keyboard users will thank you. #a11y #design", null],
  ["leo", "Sunrise hike before standup. Worth the 5 am alarm.", "https://picsum.photos/seed/linksphere-hike/900/600"],
  ["aisha", "Hot take: most loading spinners should be skeletons. #ux", null],
  ["marco", "Rate limits on login routes are not optional. #security", null],
  ["priya", "New colour palette for the side project. Thoughts?", "https://picsum.photos/seed/linksphere-palette/900/600"],
  ["leo", "TypeScript tip: `satisfies` checks a value against a type without widening it. #typescript", null],
  ["demo", "Hello LinkSphere! This is my first post. #hello", null],
];

/** Fills an empty database with demo people, posts, likes, comments and follows. */
export async function seed(connection: Connection = mongoose.connection) {
  if (connection.readyState !== 1) throw new Error("Connect to MongoDB before seeding");
  if (await UserModel.exists({})) {
    console.log("The database already has users, so nothing was added.");
    return;
  }
  const passwordHash = await bcrypt.hash("demo-password", 12);
  const users = await UserModel.insertMany(PEOPLE.map((p) => ({ ...p, passwordHash, words: searchWords(p.name, p.username) })));
  const by = Object.fromEntries(users.map((u) => [u.username!, u]));
  const start = Date.now() - POSTS.length * 3 * 60 * 60 * 1000;
  const posts = await PostModel.insertMany(
    POSTS.map(([who, text, imageUrl], i) => {
      const at = new Date(start + i * 3 * 60 * 60 * 1000);
      return { author: by[who]!._id, text, imageUrl, tags: extractTags(text), words: searchWords(text), createdAt: at };
    }),
  );
  const follows: Array<[string, string]> = [["demo", "aisha"], ["demo", "marco"], ["aisha", "priya"], ["marco", "aisha"], ["priya", "leo"], ["leo", "demo"], ["aisha", "demo"]];
  await FollowModel.insertMany(follows.map(([a, b]) => ({ follower: by[a]!._id, following: by[b]!._id })));
  const likes = posts.flatMap((p, i) => users.filter((u, j) => (i + j) % 3 === 0 && !u._id.equals(p.author)).map((u) => ({ post: p._id, user: u._id })));
  await LikeModel.insertMany(likes);
  const first = await CommentModel.create({ post: posts[0]!._id, author: by.marco!._id, text: "Did you have to change your env variables? Ours broke." });
  await CommentModel.create({ post: posts[0]!._id, author: by.aisha!._id, parent: first._id, text: "Yes: REACT_APP_ becomes VITE_. That was most of it." });
  await CommentModel.create({ post: posts[8]!._id, author: by.leo!._id, text: "Welcome!" });
  await NotificationModel.insertMany([
    { recipient: by.demo!._id, actor: by.leo!._id, type: "follow" },
    { recipient: by.demo!._id, actor: by.aisha!._id, type: "follow" },
    { recipient: by.demo!._id, actor: by.leo!._id, type: "comment", post: posts[8]!._id },
  ]);
  // Keep the stored counters in step with the rows above.
  for (const u of users) {
    await UserModel.updateOne(
      { _id: u._id },
      {
        followerCount: follows.filter(([, b]) => b === u.username).length,
        followingCount: follows.filter(([a]) => a === u.username).length,
        postCount: POSTS.filter(([who]) => who === u.username).length,
      },
    );
  }
  for (const p of posts) {
    await PostModel.updateOne(
      { _id: p._id },
      { likeCount: likes.filter((l) => l.post.equals(p._id)).length, commentCount: await CommentModel.countDocuments({ post: p._id }) },
    );
  }
  console.log(`Added ${users.length} people and ${posts.length} posts. Demo login: demo@linksphere.dev / demo-password`);
}

// `npm run seed` against the database in MONGODB_URI.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/scripts/seed.ts")) {
  const { loadEnv } = await import("../env.js");
  const env = loadEnv();
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
  await mongoose.connect(env.MONGODB_URI);
  await seed();
  await mongoose.disconnect();
}
