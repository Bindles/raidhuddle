/**
 * Starts scripts/room-server.ts as a child process on a free port and waits
 * for the URL line it prints. Shared by scripts/measure-flows.ts and
 * scripts/check-pwa.ts.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export interface RoomServerOptions {
  env?: Record<string, string>;
  /** Directory to serve instead of web/dist (for the service-worker update check). */
  dist?: string;
}

export interface RoomServerHandle {
  url: string;
  stop(): Promise<void>;
}

export async function startRoomServer(opts: RoomServerOptions = {}): Promise<RoomServerHandle> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    PORT: "0",
    ...(opts.env ?? {}),
  };
  if (opts.dist) env.ROOM_DIST = opts.dist;

  const proc = Bun.spawn(["bun", join(ROOT, "scripts", "room-server.ts")], {
    cwd: ROOT,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stop = async (): Promise<void> => {
    try {
      proc.kill();
    } catch {
      /* already exited */
    }
    await proc.exited.catch(() => 0);
  };

  const stdout = proc.stdout;
  if (!stdout || typeof stdout === "number") {
    await stop();
    throw new Error("room-server stdout missing");
  }

  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let url: string | null = null;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const remaining = Math.max(deadline - Date.now(), 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const chunk = await Promise.race([
      reader.read(),
      new Promise<{ value?: undefined; done: true }>((resolve) => {
        timer = setTimeout(() => resolve({ done: true }), remaining);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (chunk.done) break;
    if (chunk.value) buf += decoder.decode(chunk.value, { stream: true });
    const match = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) {
      url = match[0];
      break;
    }
  }
  try {
    reader.releaseLock();
  } catch {
    /* a read was still pending on timeout */
  }

  if (!url) {
    await stop();
    throw new Error(`room server did not print a URL: ${JSON.stringify(buf)}`);
  }

  return { url, stop };
}
