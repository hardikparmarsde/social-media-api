import jwt from "jsonwebtoken";
import type { CookieOptions, Response } from "express";

export const SESSION_COOKIE = "ls_session";
const MAX_AGE_S = 7 * 24 * 60 * 60;

export function cookieOptions(production: boolean): CookieOptions {
  // The frontend calls the API through its own domain (a Vercel rewrite), so the cookie is
  // first-party and SameSite=Lax is enough: browsers don't send it on cross-site POSTs.
  return { httpOnly: true, secure: production, sameSite: "lax", path: "/", maxAge: MAX_AGE_S * 1000 };
}

export function startSession(res: Response, userId: string, secret: string, production: boolean) {
  const token = jwt.sign({ sub: userId }, secret, { expiresIn: MAX_AGE_S, algorithm: "HS256" });
  res.cookie(SESSION_COOKIE, token, cookieOptions(production));
}

export function endSession(res: Response, production: boolean) {
  const { maxAge: _maxAge, ...rest } = cookieOptions(production);
  res.clearCookie(SESSION_COOKIE, rest);
}

/** The user id in a valid session token, or null. */
export function readSession(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
    return typeof payload === "object" && typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}
