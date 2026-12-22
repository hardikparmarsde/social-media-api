import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import type { Env } from "../env.js";
import { HttpError } from "./errors.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (TYPES[file.mimetype]) cb(null, true);
    else cb(new HttpError(400, "Images must be JPG, PNG, WebP or GIF"));
  },
});

/** Stores an image and returns its public URL. */
export type ImageStore = (file: Express.Multer.File, folder: "posts" | "avatars") => Promise<string>;

export const UPLOAD_DIR = path.resolve("uploads");

export function imageStore(env: Env): ImageStore {
  if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    return (file, folder) =>
      new Promise((resolve, reject) => {
        cloudinary.uploader
          .upload_stream({ folder: `linksphere/${folder}`, resource_type: "image" }, (err, result) =>
            err || !result ? reject(err ?? new Error("upload failed")) : resolve(result.secure_url),
          )
          .end(file.buffer);
      });
  }
  if (env.NODE_ENV === "production") {
    return async () => {
      throw new HttpError(503, "Image uploads aren't set up on this server");
    };
  }
  // Local development: keep files on disk and serve them from /uploads.
  return async (file, folder) => {
    const name = `${folder}-${randomUUID()}.${TYPES[file.mimetype]}`;
    await mkdir(UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(UPLOAD_DIR, name), file.buffer);
    return `/uploads/${name}`;
  };
}
