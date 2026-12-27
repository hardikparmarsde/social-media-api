import { Types } from "mongoose";
import { HttpError } from "./errors.js";

/** A cursor points just after the last item of a page; the id breaks ties. */
export function encodeCursor(item: { createdAt: Date; _id: Types.ObjectId }): string {
  return Buffer.from(`${item.createdAt.toISOString()}|${item._id.toString()}`).toString("base64url");
}

export function cursorFilter(cursor: string | undefined, order: "newest" | "oldest" = "newest") {
  if (!cursor) return {};
  const [iso, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const date = new Date(iso ?? "");
  if (Number.isNaN(date.getTime()) || !id || !Types.ObjectId.isValid(id)) throw new HttpError(400, "Invalid cursor");
  const _id = new Types.ObjectId(id);
  const next = order === "newest" ? "$lt" : "$gt";
  return { $or: [{ createdAt: { [next]: date } }, { createdAt: date, _id: { [next]: _id } }] };
}

/** Fetch one extra item to know whether there is a next page. */
export function page<T extends { createdAt: Date; _id: Types.ObjectId }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
}
