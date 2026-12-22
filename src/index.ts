import { start } from "./server.js";

start().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
