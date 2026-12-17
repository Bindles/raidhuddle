/**
 * Efficiency evidence: measured payload, cold boot, heap and warm-session bytes
 * for the built PWA, next to sourced store figures for the two main competitors.
 *
 *   bun scripts/bench-efficiency.ts
 *
 * Starts its own compressed static server for web/dist on a free port, drives
 * the real app in Chromium (Playwright), writes benchmarks/efficiency.json and
 * prints a compact table. It never edits build output. Install footprint on a
 * phone is NOT measured; package sizes and shell payload are different things.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { launchBrowser } from "./browser";
import { MIME, staticFileFor } from "./static";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, "web", "dist");
const STATS_PATH = join(ROOT, "web", "build-stats.json");
const MANIFEST_PATH = join(ROOT, "datasets", "manifest.json");
const OUT_DIR = join(ROOT, "benchmarks");
const OUT_PATH = join(OUT_DIR, "efficiency.json");
const COMPETITORS_PATH = join(OUT_DIR, "competitors.json");

if (!existsSync(STATS_PATH) || !existsSync(DIST)) {
  console.error("web/build-stats.json or web/dist missing — run `bun run build:web` first");
  process.exit(1);
}

interface BuildStats {
  builtAt: string;
  buildId: string;
  datasetId: string;
  datasetBytes: number;
  datasetBrotliBytes: number;
  shellBytes: number;
  shellFiles: number;
  files: Array<{ path: string; bytes: number; gzipBytes: number; isDataset: boolean }>;
}

const buildStats = JSON.parse(readFileSync(STATS_PATH, "utf8")) as BuildStats;
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as {
  sizes: { raw: number; gzip: number; brotli: number };
};

// ---- install payload (from the build's own measurements) -----------------
const shellFiles = buildStats.files.filter((f) => !f.isDataset);
const shellCompressedBytes = shellFiles.reduce((a, f) => a + f.gzipBytes, 0);
const installRawBytes = buildStats.shellBytes + manifest.sizes.raw;
const installTransferBytes = shellCompressedBytes + manifest.sizes.brotli;

// ---- static server on a free port, compressed like a real host -----------

interface Served {
  body: Uint8Array;
  encoding: string | null;
}

/** Compressed variants are built once per path and cached for the run. */
const compressedCache = new Map<string, { gz?: Uint8Array; br?: Uint8Array }>();

function compressedFor(file: string, body: Buffer, accept: string, isDataset: boolean): Served {
  const key = file;
  let cache = compressedCache.get(key);
  if (!cache) {
    cache = {};
    if (isDataset) {
      cache.br = brotliCompressSync(body);
    } else {
      cache.gz = gzipSync(body, { level: 9 });
    }
    compressedCache.set(key, cache);
  }
  if (isDataset && cache.br && accept.includes("br")) {
    return { body: cache.br, encoding: "br" };
  }
  if (!isDataset && cache.gz && accept.includes("gzip")) {
    return { body: cache.gz, encoding: "gzip" };
  }
  return { body: body, encoding: null };
}

let serverRequests = 0;
let serverBytesOut = 0;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    const file = staticFileFor(DIST, url.pathname);
    if (!file) return new Response("not found", { status: 404 });

    const ext = file.slice(file.lastIndexOf("."));
    const isDataset = file.endsWith(".bin");
    const body = readFileSync(file);
    const served = compressedFor(file, body, request.headers.get("accept-encoding") ?? "", isDataset);

    const headers: Record<string, string> = {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": "no-store",
      vary: "Accept-Encoding",
    };
    if (served.encoding) headers["content-encoding"] = served.encoding;
    if (file.endsWith("sw.js")) headers["service-worker-allowed"] = "/";

    serverRequests++;
    serverBytesOut += served.body.byteLength;
    return new Response(served.body as unknown as BodyInit, { headers });
  },
});

const URL_BASE = `http://127.0.0.1:${server.port}`;
const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : (((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
};

async function waitApp(page: import("playwright").Page): Promise<void> {
  await page.waitForSelector("nav.tabs button[data-view='counters']", { timeout: 90_000 });
}

async function openCountersForKyogre(page: import("playwright").Page): Promise<void> {
  await page.click("nav.tabs button[data-view='counters']");
  await page.fill("#boss-species", "Kyogre");
  await page.click("#boss-species-results button.match");
  await page.waitForSelector("table.grid tbody tr", { timeout: 60_000 });
}

const browser = await launchBrowser();
const browserVersion = browser.version();

try {
  // ---- cold load: 3 fresh contexts, 4x CPU, Fast 3G-like network -------
  const coldRuns: number[] = [];
  for (let run = 0; run < 3; run++) {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      connectionType: "cellular3g",
    });
    await page.goto(URL_BASE, { waitUntil: "commit", timeout: 90_000 });
    await waitApp(page);
    const ms = await page.evaluate(() => performance.now());
    coldRuns.push(Math.round(ms));
    await context.close();
  }
  const coldLoadMsMedian = median(coldRuns);
  const coldLoadMsRuns = coldRuns;

  // ---- JS heap after opening Counters for Kyogre -------------------------
  const heapContext = await browser.newContext(MOBILE);
  const heapPage = await heapContext.newPage();
  await heapPage.goto(URL_BASE, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await waitApp(heapPage);
  await openCountersForKyogre(heapPage);
  const perfMemory = await heapPage.evaluate(() => {
    const m = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    return typeof m?.usedJSHeapSize === "number" ? m.usedJSHeapSize : null;
  });
  let heapBytes = perfMemory;
  let heapMethod = "performance.memory.usedJSHeapSize";
  if (heapBytes === null || heapBytes <= 0) {
    const cdp = await heapContext.newCDPSession(heapPage);
    await cdp.send("Performance.enable");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const metric = metrics.find((m) => m.name === "JSHeapUsedSize");
    heapBytes = metric?.value ?? 0;
    heapMethod = "CDP Performance.getMetrics JSHeapUsedSize";
  }
  const jsHeapKB = Math.round((heapBytes / 1024) * 10) / 10;
  const counterRows = await heapPage.locator("table.grid tbody tr").count();
  await heapContext.close();

  // ---- warm session: SW active, reload + Counters + Raids ----------------
  const warmContext = await browser.newContext(MOBILE);
  const warmPage = await warmContext.newPage();
  await warmPage.goto(URL_BASE, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await waitApp(warmPage);
  await warmPage.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await warmPage.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30_000,
  });
  // One reload on the cache, so the next load is a true warm visit.
  await warmPage.reload({ waitUntil: "domcontentloaded" });
  await waitApp(warmPage);

  const reqBefore = serverRequests;
  const bytesBefore = serverBytesOut;
  await warmPage.reload({ waitUntil: "domcontentloaded" });
  await waitApp(warmPage);
  await openCountersForKyogre(warmPage);
  await warmPage.click("nav.tabs button[data-view='raids']");
  await warmPage.waitForSelector(".raids", { timeout: 30_000 });
  const warmSessionServerBytes = serverBytesOut - bytesBefore;
  const warmSessionRequests = serverRequests - reqBefore;
  const warmSessionPerfBytes = await warmPage.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const total = (nav?.transferSize ?? 0) + res.reduce((a, e) => a + (e.transferSize ?? 0), 0);
    return Math.round(total);
  });
  const swControlled = await warmPage.evaluate(() => navigator.serviceWorker.controller !== null);
  await warmContext.close();

  // ---- competitor ratios from the stored, sourced figures ----------------
  const competitors = JSON.parse(readFileSync(COMPETITORS_PATH, "utf8")) as {
    apps: Array<{
      id: string;
      name: string;
      android: { apkSizeMB: number };
      ios: { sizeMB: number };
    }>;
    sizeUnit: string;
  };
  const MB = 1_000_000;
  const app = (id: string) => competitors.apps.find((a) => a.id === id);
  const campfire = app("campfire");
  const pokeGenie = app("poke-genie");
  const round1 = (v: number): number => Math.round(v * 10) / 10;
  const ratios: Record<string, number> = {};
  if (campfire) {
    ratios.campfireAndroidApkOverInstallRaw = round1(
      (campfire.android.apkSizeMB * MB) / installRawBytes,
    );
    ratios.campfireAndroidApkOverInstallTransfer = round1(
      (campfire.android.apkSizeMB * MB) / installTransferBytes,
    );
    ratios.campfireIosAppOverInstallRaw = round1((campfire.ios.sizeMB * MB) / installRawBytes);
  }
  if (pokeGenie) {
    ratios.pokeGenieAndroidApkOverInstallRaw = round1(
      (pokeGenie.android.apkSizeMB * MB) / installRawBytes,
    );
    ratios.pokeGenieAndroidApkOverInstallTransfer = round1(
      (pokeGenie.android.apkSizeMB * MB) / installTransferBytes,
    );
    ratios.pokeGenieIosAppOverInstallRaw = round1((pokeGenie.ios.sizeMB * MB) / installRawBytes);
  }

  const result = {
    measuredAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      browser: `Chromium ${browserVersion}`,
      viewport: "390x844 mobile emulation, DPR 3",
      builtAt: buildStats.builtAt,
      buildId: buildStats.buildId,
      datasetId: buildStats.datasetId,
    },
    methods: {
      install:
        "Raw and compressed install payload from web/build-stats.json (shell files gzip) + datasets/manifest.json (dataset brotli). Excludes anything the host adds (HTTP/2 headers, TLS). Not an installed phone footprint.",
      coldLoad:
        "Median of 3 fresh browser contexts. 4x CPU throttling (CDP Emulation.setCPUThrottlingRate 4) and Fast 3G-like network (1.6 Mbps down, 750 kbps up, 150 ms latency, CDP Network.emulateNetworkConditions). Milliseconds from navigation start to the rendered tab bar (performance.now() after nav.tabs exists). Service worker install time is not included. Desktop Chromium, not a physical phone.",
      jsHeap:
        `After cold boot, open Counters and pick Kyogre (${counterRows} counter rows rendered), then read ${heapMethod}. Single run; Chromium heap only.`,
      warmSession:
        "After the service worker is active and one cached reload is done: one more reload + open Counters for Kyogre + open Raids. warmSessionBytes is the ground-truth body bytes sent by the local static server during that session (warmSessionRequests = server requests, including any service-worker script update check). warmSessionPerfTransferBytes is the page's performance resource timing transferSize sum for the same session.",
      ratios:
        "Computed only from benchmarks/competitors.json (store/AppBrain package sizes, decimal MB) divided by this benchmark's measured install payload. Package size is not installed footprint, and competitor memory/cold-load figures were not measured.",
    },
    values: {
      installRawBytes,
      installTransferBytes,
      shellRawBytes: buildStats.shellBytes,
      shellCompressedBytes,
      shellFiles: buildStats.shellFiles,
      datasetRawBytes: manifest.sizes.raw,
      datasetTransferBytes: manifest.sizes.brotli,
      coldLoadMsMedian,
      coldLoadMsRuns,
      jsHeapKB,
      jsHeapBytes: Math.round(heapBytes),
      counterRowsRendered: counterRows,
      warmSessionBytes: warmSessionServerBytes,
      warmSessionRequests,
      warmSessionPerfTransferBytes: warmSessionPerfBytes,
      serviceWorkerControlled: swControlled,
    },
    competitorRatios: ratios,
    competitorSource: "benchmarks/competitors.json (snapshot 2026-12-15)",
  };

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify(result, null, 2)}\n`);

  // ---- report ------------------------------------------------------------
  const kb = (b: number): string => (b / 1024).toFixed(1);
  const lines = [
    ["measure", "value"],
    ["install payload, raw", `${installRawBytes} B (${kb(installRawBytes)} KB)`],
    ["install payload, compressed", `${installTransferBytes} B (${kb(installTransferBytes)} KB)`],
    ["cold load, median of 3 (4x CPU, Fast 3G)", `${coldLoadMsMedian} ms (runs: ${coldLoadMsRuns.join(", ")} ms)`],
    ["JS heap, Counters for Kyogre", `${jsHeapKB} KB (${counterRows} rows)`],
    ["warm session, server bytes", `${warmSessionServerBytes} B in ${warmSessionRequests} request(s)`],
    ["warm session, page transferSize", `${warmSessionPerfBytes} B`],
  ] as const;
  const width = Math.max(...lines.map((l) => l[0].length));
  console.log("efficiency benchmark\n");
  for (const [label, value] of lines) console.log(`${label.padEnd(width)}  ${value}`);
  if (campfire) {
    console.log(
      `\nvs Campfire Android APK ${campfire.android.apkSizeMB} MB: ` +
        `${ratios.campfireAndroidApkOverInstallRaw}x smaller than our raw payload, ` +
        `${ratios.campfireAndroidApkOverInstallTransfer}x smaller than our compressed payload`,
    );
  }
  if (pokeGenie) {
    console.log(
      `vs Poke Genie Android APK ${pokeGenie.android.apkSizeMB} MB: ` +
        `${ratios.pokeGenieAndroidApkOverInstallRaw}x raw, ` +
        `${ratios.pokeGenieAndroidApkOverInstallTransfer}x compressed`,
    );
  }
  console.log("\nRatios compare package size with install payload; installed footprint was not measured.");
  console.log(`wrote ${OUT_PATH}`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      "### Efficiency benchmark",
      "",
      "| Measure | Value |",
      "| --- | --- |",
      ...lines.slice(1).map(([label, value]) => `| ${label} | ${value} |`),
      "",
      `Competitor ratios (package size / our install payload, from \`benchmarks/competitors.json\`): ${
        Object.entries(ratios)
          .map(([k, v]) => `${k} = ${v}x`)
          .join(", ")
      }`,
      "",
      "Package size is not installed footprint. Cold load is desktop Chromium with 4x CPU throttling and a Fast 3G-like network, median of 3 fresh runs.",
      "",
    ].join("\n");
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: "a" });
  }

  if (coldRuns.some((v) => !(v > 0)) || !(jsHeapKB > 0) || counterRows === 0) {
    console.error("benchmark failed: missing cold load or heap value");
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.stop(true);
}
