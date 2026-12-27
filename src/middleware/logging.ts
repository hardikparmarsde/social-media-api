import { randomUUID } from "node:crypto";
import { pino, type DestinationStream } from "pino";
import { pinoHttp } from "pino-http";

/**
 * One JSON line per request, with an id that also goes back to the browser (X-Request-Id and in error
 * bodies), so a user's error report can be matched to its log line.
 */
export function requestLogger(production: boolean, stream?: DestinationStream) {
  const options = { level: production ? "info" : "warn" };
  return pinoHttp({
    logger: stream ? pino(options, stream) : pino(options),
    genReqId: (req, res) => {
      const fromVercel = req.headers["x-vercel-id"];
      const id = typeof fromVercel === "string" && /^[\w:-]{1,100}$/.test(fromVercel) ? fromVercel : randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    autoLogging: { ignore: (req) => req.url === "/health" },
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    // Only these fields are logged. Headers are left out: the Cookie header holds the session itself.
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, path: req.url.split("?")[0] }),
      res: (res: { statusCode: number }) => ({ status: res.statusCode }),
    },
    customProps: (req) => ({ userId: (req as { userId?: string }).userId }),
  });
}
