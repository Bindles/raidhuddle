/**
 * Static dev server for web/dist.
 *
 *   bun scripts/serve.ts        → http://127.0.0.1:5173
 *
 * Bound to loopback on purpose: the preview lives on this machine.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { staticFileFor, staticHeaders } from "./static";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, "web", "dist");
// PORT=0 means "any free port" to Bun and some shells export exactly that, so
// only a positive integer is honoured here.
const envPort = Number(process.env.PORT);
const PORT = Number.isInteger(envPort) && envPort > 0 ? envPort : 5173;
const HOST = "127.0.0.1";

if (!existsSync(DIST)) {
  console.error("web/dist missing — run `bun run build:web` first");
  process.exit(1);
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(request) {
    const url = new URL(request.url);
    const file = staticFileFor(DIST, url.pathname);
    if (!file) return new Response("not found", { status: 404 });
    return new Response(Bun.file(file), { headers: staticHeaders(file) });
  },
});

console.log(`serving ${DIST}`);
console.log(`http://${server.hostname}:${server.port}`);
console.log(`pid ${process.pid}`);
