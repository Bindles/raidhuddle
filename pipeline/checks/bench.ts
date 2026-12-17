/**
 * Checks the committed efficiency evidence against the build it describes and
 * the sourced competitor file.
 *
 *   bun pipeline/checks/bench.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BENCH_VALUES } from "../../scripts/bench-keys";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const failures: string[] = [];
const check = (ok: boolean, msg: string): void => {
  if (!ok) failures.push(msg);
};

const efficiencyPath = join(ROOT, "benchmarks", "efficiency.json");
const competitorsPath = join(ROOT, "benchmarks", "competitors.json");
const statsPath = join(ROOT, "web", "build-stats.json");
const manifestPath = join(ROOT, "datasets", "manifest.json");
const budgetPath = join(ROOT, "budget.json");

for (const p of [efficiencyPath, competitorsPath, statsPath, manifestPath, budgetPath]) {
  if (!existsSync(p)) {
    console.error(`missing ${p}`);
    process.exit(1);
  }
}

interface Efficiency {
  measuredAt?: string;
  environment?: { buildId?: string; browser?: string; platform?: string };
  methods?: Record<string, string>;
  values?: {
    installRawBytes?: number;
    installTransferBytes?: number;
    coldLoadMsMedian?: number;
    coldLoadMsRuns?: number[];
    jsHeapKB?: number;
    warmSessionBytes?: number;
    warmSessionRequests?: number;
    warmSessionPerfTransferBytes?: number;
    counterRowsRendered?: number;
  };
  competitorRatios?: Record<string, number>;
}

interface CompetitorFile {
  snapshot?: string;
  note?: string;
  sizeUnit?: string;
  apps?: Array<{
    id?: string;
    name?: string;
    android?: { apkSizeMB?: number; sizeSourceUrl?: string; storeUrl?: string };
    ios?: { sizeMB?: number; storeUrl?: string };
    sources?: string[];
  }>;
}

const efficiency = JSON.parse(readFileSync(efficiencyPath, "utf8")) as Efficiency;
const competitors = JSON.parse(readFileSync(competitorsPath, "utf8")) as CompetitorFile;
const stats = JSON.parse(readFileSync(statsPath, "utf8")) as {
  buildId: string;
  datasetId: string;
  shellBytes: number;
  datasetBytes: number;
  datasetBrotliBytes: number;
  files: Array<{ gzipBytes: number; isDataset: boolean }>;
};
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  sizes: { raw: number; brotli: number };
};
const budget = JSON.parse(readFileSync(budgetPath, "utf8")) as {
  caps?: Record<string, unknown>;
};

// ---- measured values ------------------------------------------------------
const v = efficiency.values ?? {};
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
check(num(v.installRawBytes) && v.installRawBytes > 0, "installRawBytes must be positive");
check(num(v.installTransferBytes) && v.installTransferBytes > 0, "installTransferBytes must be positive");
check(num(v.coldLoadMsMedian) && v.coldLoadMsMedian > 0, "coldLoadMsMedian must be positive");
check(Array.isArray(v.coldLoadMsRuns) && v.coldLoadMsRuns.length === 3, "coldLoadMsRuns must have 3 runs");
check(
  Array.isArray(v.coldLoadMsRuns) && v.coldLoadMsRuns.every((x) => num(x) && x > 0),
  "coldLoadMsRuns must be positive numbers",
);
check(num(v.jsHeapKB) && v.jsHeapKB > 0, "jsHeapKB must be positive");
// A warm session can honestly cost 0 network bytes when the service worker
// serves everything from cache, so zero is valid; a missing or negative value is not.
check(num(v.warmSessionBytes) && v.warmSessionBytes >= 0, "warmSessionBytes must be a non-negative number");
check(
  num(v.warmSessionRequests) && v.warmSessionRequests >= 0,
  "warmSessionRequests must be a non-negative number",
);
check(
  num(v.warmSessionPerfTransferBytes) && v.warmSessionPerfTransferBytes >= 0,
  "warmSessionPerfTransferBytes must be a non-negative number",
);
check(num(v.counterRowsRendered) && v.counterRowsRendered > 0, "counterRowsRendered must be positive");

// ---- benchmark caps are enforced by the budget gate -----------------------
for (const [key, field] of BENCH_VALUES) {
  const cap = budget.caps?.[key];
  const value = v[field];
  check(num(cap) && cap > 0, `budget.json cap ${key} must be a positive number`);
  if (num(cap) && num(value)) {
    check(value <= cap, `${key} measured ${value} exceeds cap ${cap}`);
  } else if (num(cap)) {
    check(false, `efficiency value ${field} missing for ${key}`);
  }
}
check(
  typeof efficiency.measuredAt === "string" && Number.isFinite(Date.parse(efficiency.measuredAt)),
  "measuredAt must be an ISO timestamp",
);

// ---- evidence matches the current build -----------------------------------
check(
  stats.shellBytes + manifest.sizes.raw === v.installRawBytes,
  `installRawBytes ${v.installRawBytes} does not match shellBytes + dataset raw ${
    stats.shellBytes + manifest.sizes.raw
  }`,
);
const shellGzip = stats.files.filter((f) => !f.isDataset).reduce((a, f) => a + f.gzipBytes, 0);
check(
  shellGzip + manifest.sizes.brotli === v.installTransferBytes,
  `installTransferBytes ${v.installTransferBytes} does not match shell gzip + dataset brotli ${
    shellGzip + manifest.sizes.brotli
  }`,
);
check(
  efficiency.environment?.buildId === stats.buildId,
  `benchmark was measured on build ${efficiency.environment?.buildId ?? "?"} but web/build-stats.json is ${
    stats.buildId
  } — rerun bun scripts/bench-efficiency.ts`,
);

// ---- method notes must name the throttling used ---------------------------
const methods = Object.values(efficiency.methods ?? {}).join(" ");
check(/4x CPU/i.test(methods), "method notes must mention 4x CPU throttling");
check(/Fast 3G/i.test(methods) && /1\.6 Mbps/i.test(methods), "method notes must mention the Fast 3G-like network");
check(/not (a )?installed/i.test(methods), "method notes must state that installed footprint is not measured");

// ---- competitor evidence --------------------------------------------------
check(Array.isArray(competitors.apps) && competitors.apps.length >= 2, "competitors.json needs both apps");
check(typeof competitors.snapshot === "string" && /^\d{4}-\d{2}-\d{2}$/.test(competitors.snapshot), "competitors.snapshot date");
check(typeof competitors.note === "string" && /not the installed footprint/i.test(competitors.note), "competitors.note must state package size is not installed footprint");

const getApp = (id: string) => competitors.apps?.find((a) => a.id === id);
for (const id of ["poke-genie", "campfire"]) {
  const app = getApp(id);
  check(Boolean(app), `competitors.json missing app ${id}`);
  if (!app) continue;
  check(num(app.android?.apkSizeMB) && app.android!.apkSizeMB! > 0, `${id}: android.apkSizeMB`);
  check(typeof app.android?.sizeSourceUrl === "string" && app.android.sizeSourceUrl.startsWith("https://"), `${id}: android.sizeSourceUrl`);
  check(typeof app.android?.storeUrl === "string" && app.android.storeUrl.startsWith("https://"), `${id}: android.storeUrl`);
  check(num(app.ios?.sizeMB) && app.ios!.sizeMB! > 0, `${id}: ios.sizeMB`);
  check(typeof app.ios?.storeUrl === "string" && app.ios.storeUrl.startsWith("https://"), `${id}: ios.storeUrl`);
  check(Array.isArray(app.sources) && app.sources.length >= 3, `${id}: needs at least 3 source URLs`);
  check(
    Array.isArray(app.sources) && app.sources.every((u) => typeof u === "string" && u.startsWith("https://")),
    `${id}: every source must be an https URL`,
  );
}

// ---- ratios are derived from the stored figures, not invented ------------
const MB = 1_000_000;
const ratios = efficiency.competitorRatios ?? {};
const expectRatio = (key: string, apkMB: number | undefined, payload: number | undefined): void => {
  if (!num(apkMB) || !num(payload) || payload <= 0) return;
  const expected = (apkMB * MB) / payload;
  const got = ratios[key];
  check(
    num(got) && Math.abs(got - expected) / expected < 0.02,
    `ratio ${key} should be about ${expected.toFixed(1)}, got ${String(got)}`,
  );
};
expectRatio("campfireAndroidApkOverInstallRaw", getApp("campfire")?.android?.apkSizeMB, v.installRawBytes);
expectRatio("campfireAndroidApkOverInstallTransfer", getApp("campfire")?.android?.apkSizeMB, v.installTransferBytes);
expectRatio("pokeGenieAndroidApkOverInstallRaw", getApp("poke-genie")?.android?.apkSizeMB, v.installRawBytes);
expectRatio("pokeGenieAndroidApkOverInstallTransfer", getApp("poke-genie")?.android?.apkSizeMB, v.installTransferBytes);

if (failures.length > 0) {
  console.error(`bench check failed (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `bench check OK: install ${efficiency.values?.installRawBytes} B raw / ${efficiency.values?.installTransferBytes} B compressed, ` +
    `cold ${efficiency.values?.coldLoadMsMedian} ms, heap ${efficiency.values?.jsHeapKB} KB, ` +
    `warm ${efficiency.values?.warmSessionBytes} B, ${competitors.apps?.length} competitors sourced`,
);
