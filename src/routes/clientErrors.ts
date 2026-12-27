import { Router } from "express";
import { z } from "zod";
import { parse } from "../lib/errors.js";

const report = z.object({
  message: z.string().max(500),
  stack: z.string().max(4000).optional(),
  path: z.string().max(200),
});

/** The app sends its crashes here so they show up in the server logs next to API errors. */
export function clientErrorRoutes() {
  const r = Router();
  r.post("/", (req, res) => {
    req.log?.error({ clientError: parse(report, req.body) }, "browser error");
    res.status(204).end();
  });
  return r;
}
