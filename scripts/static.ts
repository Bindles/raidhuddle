/**
 * Shared static-file rules for scripts/serve.ts, scripts/room-server.ts and
 * scripts/bench-efficiency.ts. One copy of the MIME table and one safe path
 * resolver so the three servers cannot drift apart.
 */
import { existsSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * Resolve a URL pathname to a file inside `dist`.
 *
 * Returns null for malformed escapes, NUL bytes, paths that leave `dist`, or
 * when there is no index.html to fall back to. Directories and missing files
 * fall back to `dist/index.html` (single-page app routing).
 */
/** Response headers shared by the static servers. The service worker is never cached. */
export function staticHeaders(file: string, extra: Record<string, string> = {}): Record<string, string> {
  const ext = file.slice(file.lastIndexOf(".")).toLowerCase();
  const headers: Record<string, string> = {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": "no-store",
    ...extra,
  };
  if (file.endsWith("sw.js")) headers["service-worker-allowed"] = "/";
  return headers;
}

export function staticFileFor(dist: string, urlPathname: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  if (pathname.endsWith("/")) pathname += "index.html";

  const root = normalize(dist);
  const resolved = normalize(join(root, pathname));
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (resolved !== root && !resolved.startsWith(prefix)) return null;

  let file = resolved;
  if (!existsSync(file) || statSync(file).isDirectory()) {
    const fallback = join(root, "index.html");
    if (!existsSync(fallback)) return null;
    file = fallback;
  }
  return file;
}
