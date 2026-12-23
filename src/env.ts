import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  // Just the name (the part after "@" in CLOUDINARY_URL). It is sent to browsers, so a pasted
  // cloudinary://key:secret@name line must be refused, not passed along.
  CLOUDINARY_CLOUD_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, "use only the cloud name (the part after @ in CLOUDINARY_URL), not the whole URL")
    .optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // A blank line in .env (KEY=) means "not set", not "set to an empty string".
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== "")));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment variables:\n${problems}`);
  }
  return parsed.data;
}

export const clientOrigins = (env: Env) =>
  env.CLIENT_ORIGIN.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
