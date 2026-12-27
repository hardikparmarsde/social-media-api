import type { IncrementResponse, Options, Store } from "express-rate-limit";
import { Schema, model } from "mongoose";

const hitsSchema = new Schema({ _id: { type: String, required: true }, hits: { type: Number, required: true }, resetAt: { type: Date, required: true } }, { versionKey: false });
// MongoDB deletes each counter by itself once its window is over.
hitsSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });
export const RateLimitModel = model("RateLimit", hitsSchema);

/**
 * Counts attempts in MongoDB. On Vercel several copies of the API can run at once and each has its own
 * memory, so a counter kept in memory would give an attacker a fresh allowance on every copy.
 */
export class MongoRateLimitStore implements Store {
  private windowMs = 60_000;
  constructor(readonly prefix: string) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const now = new Date();
    const over = { $lte: [{ $ifNull: ["$resetAt", new Date(0)] }, now] };
    // One atomic step: start a new window if the old one is over, otherwise add one.
    const update = [
      {
        $set: {
          hits: { $cond: [over, 1, { $add: ["$hits", 1] }] },
          resetAt: { $cond: [over, new Date(now.getTime() + this.windowMs), "$resetAt"] },
        },
      },
    ];
    const row = await RateLimitModel.collection.findOneAndUpdate({ _id: this.prefix + key } as never, update, { upsert: true, returnDocument: "after" });
    return { totalHits: row!.hits as number, resetTime: row!.resetAt as Date };
  }

  async decrement(key: string) {
    await RateLimitModel.updateOne({ _id: this.prefix + key, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string) {
    await RateLimitModel.deleteOne({ _id: this.prefix + key });
  }
}
