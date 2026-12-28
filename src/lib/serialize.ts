import type { Types } from "mongoose";
import { FollowModel, LikeModel } from "../models/social.js";

type Id = Types.ObjectId;

export interface UserLike {
  _id: Id;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
  email?: string;
  followerCount?: number;
  followingCount?: number;
  postCount?: number;
  googleId?: string | null;
  passwordHash?: string | null;
  createdAt?: Date;
}

/** What anyone may see about a user. Never the email or password. */
export const publicUser = (u: UserLike) => ({
  id: u._id.toString(),
  name: u.name,
  username: u.username ?? null,
  avatarUrl: u.avatarUrl ?? null,
  bio: u.bio ?? "",
});

export const profile = (u: UserLike, isFollowing: boolean | null) => ({
  ...publicUser(u),
  followerCount: u.followerCount ?? 0,
  followingCount: u.followingCount ?? 0,
  postCount: u.postCount ?? 0,
  joinedAt: u.createdAt?.toISOString() ?? null,
  isFollowing,
});

/** The signed-in user's own account, which includes the email. Load the user with "+passwordHash": it is left out by default. */
export const me = (u: UserLike & { email: string }) => ({
  ...profile(u, null),
  email: u.email,
  hasGoogle: !!u.googleId,
  hasPassword: !!u.passwordHash,
  needsOnboarding: !u.username,
});

export interface PostLike {
  _id: Id;
  author: UserLike | Id | null;
  text: string;
  imageUrl?: string | null;
  tags: string[];
  likeCount: number;
  commentCount: number;
  createdAt: Date;
  editedAt?: Date | null;
}

/** Posts with their author and whether the viewer liked them. */
export async function posts(rows: PostLike[], viewerId: string | null) {
  const liked = viewerId
    ? new Set(
        (await LikeModel.find({ user: viewerId, post: { $in: rows.map((p) => p._id) } }, { post: 1 }).lean()).map((l) =>
          l.post.toString(),
        ),
      )
    : new Set<string>();
  return rows.map((p) => ({
    id: p._id.toString(),
    author: p.author && "name" in p.author ? publicUser(p.author) : null,
    text: p.text,
    imageUrl: p.imageUrl ?? null,
    tags: p.tags,
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    likedByMe: liked.has(p._id.toString()),
    createdAt: p.createdAt.toISOString(),
    edited: !!p.editedAt,
  }));
}

export async function isFollowing(viewerId: string | null, userId: string): Promise<boolean | null> {
  if (!viewerId) return null;
  if (viewerId === userId) return null;
  return !!(await FollowModel.exists({ follower: viewerId, following: userId }));
}
