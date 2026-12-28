import type { Request } from "express";
import { ipKeyGenerator, rateLimit, type Options } from "express-rate-limit";
import { MongoRateLimitStore } from "../lib/rateLimitStore.js";

const address = (req: Request) => ipKeyGenerator(req.ip ?? "");

const limiter = (minutes: number, max: number, rest: Partial<Options>) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { message: "Too many requests. Please wait a few minutes and try again." } },
    ...rest,
  });

/** Everything: a loose limit kept in memory, per person when signed in, per address when not. */
export const generalLimit = () => limiter(1, 300, { keyGenerator: (req) => (req.userId ? `user:${req.userId}` : address(req)) });

/**
 * Sign-in attempts, counted in MongoDB so all copies of the API share the count.
 * Guessing one account's password: 10 wrong tries. Trying many accounts from one place: 100 tries.
 * Reading the session (/auth/me) is not an attempt and is not counted here.
 */
export const signInLimits = () => [
  limiter(15, 100, { keyGenerator: address, store: new MongoRateLimitStore("auth:") }),
  limiter(15, 10, {
    keyGenerator: (req) => `${address(req)}|${String(req.body?.email ?? "").trim().toLowerCase().slice(0, 200)}`,
    store: new MongoRateLimitStore("account:"),
    skip: (req) => typeof req.body?.email !== "string",
    skipSuccessfulRequests: true,
  }),
];

/** Wrong passwords when deleting an account, so a stolen session can't be used to guess the password. */
export const deleteAccountLimit = () =>
  limiter(15, 10, { keyGenerator: (req) => `${req.userId}`, store: new MongoRateLimitStore("delete:"), skipSuccessfulRequests: true });

/** Crash reports from browsers: few are needed, and anyone can send them. */
export const reportLimit = () => limiter(10, 20, { keyGenerator: address });
