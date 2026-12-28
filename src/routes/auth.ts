import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { UserModel } from "../models/user.js";
import { HttpError, parse } from "../lib/errors.js";
import { endSession, startSession } from "../lib/session.js";
import { me } from "../lib/serialize.js";
import { searchWords } from "../lib/words.js";
import { signInLimits } from "../middleware/limits.js";
import { isDuplicate } from "../middleware/errors.js";
import type { GoogleProfile, GoogleVerifier } from "../lib/google.js";
import { requireUser, userId } from "../middleware/auth.js";

const email = z.string().trim().toLowerCase().email("Enter a valid email");
const signupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(60),
  email,
  password: z.string().min(8, "Use at least 8 characters").max(200),
});
const loginSchema = z.object({ email, password: z.string().min(1, "Enter your password") });

/** The account for a Google profile: found by Google id, linked by verified email, or created. */
async function googleAccount(g: GoogleProfile) {
  const known = await UserModel.findOne({ googleId: g.googleId }).select("+passwordHash");
  if (known) return known;
  const byEmail = await UserModel.findOne({ email: g.email.toLowerCase() }).select("+passwordHash");
  if (!byEmail) {
    const name = g.name.slice(0, 60);
    return UserModel.create({ name, words: searchWords(name), email: g.email, googleId: g.googleId, avatarUrl: g.picture });
  }
  // Link Google to an existing email account only when Google has verified the address.
  if (!g.emailVerified) throw new HttpError(409, "An account with this email already exists. Sign in with your password.");
  byEmail.googleId = g.googleId;
  byEmail.avatarUrl ??= g.picture;
  return byEmail.save();
}

export function authRoutes(opts: { secret: string; production: boolean; verifyGoogle: GoogleVerifier | null; limits: boolean }) {
  const r = Router();
  if (opts.limits) r.post(["/signup", "/login", "/google"], ...signInLimits());
  const signIn = (res: Parameters<typeof startSession>[0], id: string) => startSession(res, id, opts.secret, opts.production);

  r.post("/signup", async (req, res) => {
    const body = parse(signupSchema, req.body);
    if (await UserModel.exists({ email: body.email })) {
      throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    }
    const user = await UserModel.create({ name: body.name, words: searchWords(body.name), email: body.email, passwordHash: await bcrypt.hash(body.password, 12) });
    signIn(res, user.id);
    res.status(201).json({ user: me(user) });
  });

  r.post("/login", async (req, res) => {
    const body = parse(loginSchema, req.body);
    const user = await UserModel.findOne({ email: body.email }).select("+passwordHash");
    // The same answer whether the email or the password is wrong, so emails can't be probed.
    const ok = user?.passwordHash ? await bcrypt.compare(body.password, user.passwordHash) : false;
    if (!user || !ok) {
      if (user && !user.passwordHash && user.googleId) throw new HttpError(401, "This account uses Google. Continue with Google instead.");
      throw new HttpError(401, "Wrong email or password");
    }
    signIn(res, user.id);
    res.json({ user: me(user) });
  });

  r.post("/google", async (req, res) => {
    if (!opts.verifyGoogle) throw new HttpError(503, "Google sign-in isn't set up on this server");
    const { credential } = parse(z.object({ credential: z.string().min(10) }), req.body);
    let g;
    try {
      g = await opts.verifyGoogle(credential);
    } catch (err) {
      // Log Google's reason (e.g. a client ID mismatch), never the token itself.
      req.log?.warn({ reason: err instanceof Error ? err.message : String(err) }, "Google sign-in rejected");
      throw new HttpError(401, "Google sign-in failed. Please try again.");
    }
    // Two sign-ins at the same moment can both try to create the account. The second one is refused by
    // the unique index; by then the account exists, so looking again finds it.
    const user = await googleAccount(g).catch((err: unknown) => {
      if (isDuplicate(err)) return googleAccount(g);
      throw err;
    });
    signIn(res, user.id);
    res.json({ user: me(user) });
  });

  r.post("/logout", (_req, res) => {
    endSession(res, opts.production);
    res.status(204).end();
  });

  r.get("/me", requireUser, async (req, res) => {
    const user = await UserModel.findById(userId(req), "+passwordHash");
    if (!user) {
      endSession(res, opts.production);
      throw new HttpError(401, "Please sign in again");
    }
    res.json({ user: me(user) });
  });

  return r;
}
