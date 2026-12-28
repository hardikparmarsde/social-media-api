import { Schema, model, type InferSchemaType, type HydratedDocument } from "mongoose";

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    /** Chosen during onboarding; null until then. */
    username: { type: String, lowercase: true, trim: true, default: null },
    passwordHash: { type: String, default: null, select: false },
    googleId: { type: String, default: null },
    avatarUrl: { type: String, default: null },
    bio: { type: String, default: "", maxlength: 160 },
    /** Words of the name and username, for search. Left out of normal reads. */
    words: { type: [String], default: undefined, select: false },
    followerCount: { type: Number, default: 0 },
    followingCount: { type: Number, default: 0 },
    postCount: { type: Number, default: 0 },
    /** Set while the account and everything in it is being removed. */
    deletingAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Unique only among real values: many users have no username (before onboarding) or no Google account.
userSchema.index({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: "string" } } });
userSchema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } });

userSchema.index({ words: 1 });
// "Who to follow" lists the most followed people first.
userSchema.index({ followerCount: -1, postCount: -1, createdAt: -1 });

export type User = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<User>;
export const UserModel = model("User", userSchema);

/** The public demo login. Everyone knows its password, so nobody may delete it. */
export const DEMO_EMAIL = "demo@linksphere.dev";

const DELETION_LIMIT_MS = 10 * 60_000;
/** Matches accounts that may change things. A deletion that was cut off stops counting after 10 minutes, so it can be tried again. */
export const canWrite = () => ({ $or: [{ deletingAt: null }, { deletingAt: { $lte: new Date(Date.now() - DELETION_LIMIT_MS) } }] });
