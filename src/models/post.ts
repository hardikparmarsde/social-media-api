import { Schema, model, type InferSchemaType } from "mongoose";

const postSchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, default: "", trim: true, maxlength: 2000 },
    imageUrl: { type: String, default: null },
    tags: { type: [String], default: [] },
    /** The words of the text, for search. Left out of normal reads. */
    words: { type: [String], default: undefined, select: false },
    likeCount: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    /** Set when the author edits the text; likes and comments don't count as edits. */
    editedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
// Newest first, with the id to break ties: the order the feed pages through.
postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ author: 1, createdAt: -1, _id: -1 });
postSchema.index({ tags: 1, createdAt: -1, _id: -1 });
postSchema.index({ words: 1, createdAt: -1 });

export type Post = InferSchemaType<typeof postSchema>;
export const PostModel = model("Post", postSchema);
