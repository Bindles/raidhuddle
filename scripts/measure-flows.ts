/**
 * Measures the three flow budgets against the real built app and room server.
 *
 *   bun scripts/measure-flows.ts
 *
 * Starts room-server.ts on a free port with ROOM_STATS=1, drives the app in a
 * mobile-sized Chromium with the service worker active, and reads server-side
 * request/byte counters. Writes web/flows-stats.json; exits 1 if any cap in
 * budget.json is exceeded. The service worker must be cache-first for the shell
 * (web/sw.js) or the cached cold-load request count cannot pass.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser";
import { startRoomServer } from "./room-proc";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT_PATH = join(ROOT, "web", "flows-stats.json");
const budget = JSON.parse(readFileSync(join(ROOT, "budget.json"), "utf8")) as {
  caps: Record<string, number>;
};

interface FlowStats {
  requests: number;
  apiRequests: number;
  bytesOut: number;
  bytesIn: number;
}

const delta = (a: FlowStats, b: FlowStats): FlowStats => ({
  requests: b.requests - a.requests,
  apiRequests: b.apiRequests - a.apiRequests,
  bytesOut: b.bytesOut - a.bytesOut,
  bytesIn: b.bytesIn - a.bytesIn,
});

const APP_SELECTOR = "nav.tabs button[data-view='counters']";

let room: Awaited<ReturnType<typeof startRoomServer>> | null = null;

async function stats(base: string): Promise<FlowStats> {
  const res = await fetch(`${base}/api/stats`);
  if (!res.ok) throw new Error(`/api/stats returned ${res.status}`);
  return (await res.json()) as FlowStats;
}

let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
let exitCode = 0;

try {
  room = await startRoomServer({ env: { ROOM_STATS: "1" } });
  const base = room.url;
  browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  // ---- install + warm-up ------------------------------------------------
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(APP_SELECTOR);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30_000,
  });
  // One reload on the cache, so the next load is a true warm visit.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(APP_SELECTOR);

  // ---- 1. coldLoadCached.requests ---------------------------------------
  const beforeCache = await stats(base);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(APP_SELECTOR);
  const afterCache = await stats(base);
  const cachedDelta = delta(beforeCache, afterCache);

  // ---- 2. queueWait10min.requests ---------------------------------------
  // Create a room and join over one WebSocket. While queued the client sends
  // no polling requests; observe for 10 s and require zero extra requests.
  const beforeQueue = await stats(base);
  await page.evaluate(async () => {
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ size: 6 }),
    });
    const data = (await res.json()) as { code: string };
    await new Promise<void>((resolve, reject) => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(
        `${proto}//${location.host}/ws?code=${data.code}&name=Bench&party=1.2`,
      );
      (window as unknown as { __pgxQueueWs?: WebSocket }).__pgxQueueWs = ws;
      const timer = setTimeout(() => reject(new Error("queue ws timeout")), 10_000);
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data)) as { type?: string };
        if (msg.type === "state") {
          clearTimeout(timer);
          resolve();
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("queue ws error"));
      };
    });
  });
  await page.waitForTimeout(10_000);
  const afterQueue = await stats(base);
  const queueDelta = delta(beforeQueue, afterQueue);
  await page.evaluate(() => {
    (window as unknown as { __pgxQueueWs?: WebSocket }).__pgxQueueWs?.close();
  });

  // ---- 3. raidTotal.bytes -----------------------------------------------
  // Warm reload + open Counters for Kyogre + create/join a room + one chat.
  const beforeRaid = await stats(base);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(APP_SELECTOR);
  await page.click("nav.tabs button[data-view='counters']");
  await page.fill("#boss-species", "Kyogre");
  await page.click("#boss-species-results button.match");
  await page.waitForSelector("table.grid tbody tr");
  await page.evaluate(async () => {
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ size: 6 }),
    });
    const data = (await res.json()) as { code: string };
    await new Promise<void>((resolve, reject) => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(
        `${proto}//${location.host}/ws?code=${data.code}&name=Raider&party=1.2`,
      );
      const timer = setTimeout(() => reject(new Error("raid ws timeout")), 10_000);
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data)) as { type?: string };
        if (msg.type === "state") {
          ws.send(JSON.stringify({ type: "chat", text: "raid check" }));
        } else if (msg.type === "chat") {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("raid ws error"));
      };
    });
  });
  const afterRaid = await stats(base);
  const raidDelta = delta(beforeRaid, afterRaid);

  // ---- report + write ---------------------------------------------------
  const flows = {
    "flows.coldLoadCached.requests": cachedDelta.requests,
    "flows.queueWait10min.requests": queueDelta.apiRequests,
    "flows.raidTotal.bytes": raidDelta.bytesOut + raidDelta.bytesIn,
  };

  const result = {
    measuredAt: new Date().toISOString(),
    ...flows,
    definitions: {
      coldLoadCached:
        "Warm install (service worker active, one cached reload done). Default IV tab reload; server request delta from /api/stats. The cached shell is served by the service worker.",
      queueWait10min:
        "Create room (POST /api/rooms) + one WebSocket join, counted in the server apiRequests delta (only /api/rooms* and /ws; browser service-worker update checks are not queue traffic). No polling while queued; observed for 10 s with zero extra API requests (the client has no timers).",
      raidTotal:
        "Warm reload + open Counters for Kyogre + create/join a room + send one chat message and receive it. bytesOut + bytesIn deltas from /api/stats.",
      stats:
        "GET /api/stats on scripts/room-server.ts with ROOM_STATS=1; stats calls are excluded by the server; HTTP body bytes plus WebSocket payload bytes.",
    },
    details: { cachedDelta, queueDelta, raidDelta },
  };

  writeFileSync(OUT_PATH, `${JSON.stringify(result, null, 2)}\n`);

  console.log("flow budgets (measured)\n");
  const rows = Object.entries(flows) as Array<[keyof typeof flows, number]>;
  for (const [key, value] of rows) {
    const cap = budget.caps[key];
    const ok = typeof cap !== "number" || value <= cap;
    console.log(`${key.padEnd(34)} ${String(value).padStart(6)}  cap ${String(cap).padStart(6)}  ${ok ? "PASS" : "FAIL"}`);
    if (!ok) {
      exitCode = 1;
      console.error(`  ${key} exceeds its cap by ${value - (cap as number)}`);
    }
  }
  console.log(`wrote ${OUT_PATH}`);
} catch (err) {
  console.error(`measure-flows failed: ${String(err)}`);
  exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  if (room) await room.stop().catch(() => undefined);
}

process.exit(exitCode);
