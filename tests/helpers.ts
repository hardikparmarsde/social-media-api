import request from "supertest";
import { createApp, type AppDeps } from "../src/app.js";
import { loadEnv } from "../src/env.js";
import type { GoogleProfile } from "../src/lib/google.js";

/** Google tokens in tests are JSON of the profile they stand for; "bad" fails like a forged token. */
export const fakeGoogleToken = (p: Partial<GoogleProfile> = {}) =>
  JSON.stringify({ googleId: "g-1", email: "g@example.com", emailVerified: true, name: "Gia Google", picture: "https://example.com/g.png", ...p });

export function testApp(extra: Partial<AppDeps> = {}) {
  const env = loadEnv({ NODE_ENV: "test", JWT_SECRET: "test-secret-test-secret-test-secret-1234", CLIENT_ORIGIN: "http://localhost:5173" });
  const stored: string[] = [];
  const removed: string[] = [];
  const app = createApp({
    ...extra,
    env,
    verifyGoogle: async (credential) => {
      if (credential === "bad-token-xyz") throw new Error("invalid");
      return JSON.parse(credential) as GoogleProfile;
    },
    storeImage: {
      save: async (file, folder) => {
        const url = `https://img.test/${folder}/${stored.length}-${file.originalname}`;
        stored.push(url);
        return url;
      },
      direct: (folder, _userId) => ({ url: "https://upload.test", fields: { folder, signature: "sig" }, maxBytes: 10 }),
      owns: (url, folder) => url.startsWith(`https://img.test/${folder}/`),
      remove: async (url) => void removed.push(url),
    },
  });
  return { app, stored, removed };
}

/** A signed-in client: keeps the session cookie between requests. */
export async function signedIn(app: ReturnType<typeof testApp>["app"], who: { name?: string; email: string; username?: string }) {
  const agent = request.agent(app);
  const res = await agent.post("/auth/signup").send({ name: who.name ?? "Test User", email: who.email, password: "password123" });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  if (who.username) await agent.patch("/users/me").send({ username: who.username }).expect(200);
  return agent;
}
