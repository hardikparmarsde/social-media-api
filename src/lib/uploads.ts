import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import type { Env } from "../env.js";
import { HttpError } from "./errors.js";

/** Cloudinary's free plan accepts images up to 10 MB. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (TYPES[file.mimetype]) cb(null, true);
    else cb(new HttpError(400, "Images must be JPG, PNG, WebP or GIF"));
  },
});

export type ImageFolder = "posts" | "avatars";

/** What the browser needs to upload a file straight to the image host: POST `fields` + `file` to `url`. */
export interface DirectUpload {
  url: string;
  fields: Record<string, string>;
  maxBytes: number;
}

export interface ImageStore {
  /** Upload a file that came through the API; returns its public URL. */
  save(file: Express.Multer.File, folder: ImageFolder): Promise<string>;
  /** Signed details for a browser upload that skips the API, or null when uploads must go through the API. */
  direct(folder: ImageFolder): DirectUpload | null;
  /** True when a URL the browser sends back points at our own uploads in that folder. */
  owns(url: string, folder: ImageFolder): boolean;
}

export const UPLOAD_DIR = path.resolve("uploads");

export function imageStore(env: Env): ImageStore {
  const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = env;
  if (cloud && key && secret) {
    cloudinary.config({ cloud_name: cloud, api_key: key, api_secret: secret, secure: true });
    const base = `https://res.cloudinary.com/${cloud}/image/upload/`;
    return {
      save: (file, folder) =>
        new Promise((resolve, reject) => {
          cloudinary.uploader
            .upload_stream({ folder: `linksphere/${folder}`, resource_type: "image" }, (err, result) =>
              err || !result ? reject(err ?? new Error("upload failed")) : resolve(result.secure_url),
            )
            .end(file.buffer);
        }),
      direct: (folder) => {
        // Signed, so only signed-in people can upload, only into our folder and only as images.
        const params = { allowed_formats: "jpg,png,webp,gif", folder: `linksphere/${folder}`, timestamp: String(Math.round(Date.now() / 1000)) };
        const signature = cloudinary.utils.api_sign_request(params, secret);
        return { url: `https://api.cloudinary.com/v1_1/${cloud}/image/upload`, fields: { ...params, api_key: key, signature }, maxBytes: MAX_IMAGE_BYTES };
      },
      owns: (url, folder) => url.startsWith(base) && url.includes(`/linksphere/${folder}/`) && !/[\s"'<>]/.test(url),
    };
  }
  if (env.NODE_ENV === "production") {
    return {
      save: async () => {
        throw new HttpError(503, "Image uploads aren't set up on this server");
      },
      direct: () => null,
      owns: () => false,
    };
  }
  // Local development: keep files on disk and serve them from /uploads.
  return {
    save: async (file, folder) => {
      const name = `${folder}-${randomUUID()}.${TYPES[file.mimetype]}`;
      await mkdir(UPLOAD_DIR, { recursive: true });
      await writeFile(path.join(UPLOAD_DIR, name), file.buffer);
      return `/uploads/${name}`;
    },
    direct: () => null,
    owns: () => false,
  };
}
