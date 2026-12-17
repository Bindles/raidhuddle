/**
 * The resource gate.
 *
 * Three rules:
 *   1. caps     — hard limits from the plan. Exceed one and the build fails.
 *   2. baseline — a ratchet. Artifacts are deterministic, so a regression is
 *                 any increase over the recorded baseline, and it fails too.
 *   3. live caps — flow and benchmark counts are live measurements, so they
 *                 are enforced against their cap only (no baseline ratchet).
 *
 * `bun scripts/budget.ts`          check (CI entry point)
 * `bun scripts/budget.ts --update` re-record the baseline after a deliberate change
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Dataset } from "../src/dataset/reader";
import { BENCH_VALUES } from "./bench-keys";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BUDGET_PATH = join(ROOT, "budget.json");
const UPDATE = process.argv.includes("--update");

interface BudgetFile {
  version: number;
  updated: string;
  caps: Record<string, number>;
  baseline: Record<string, number>;
  /** Paths that must exist before their cap can be measured (M2 onward). */
  pending: Record<string, string>;
}

const budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8")) as BudgetFile;

// ---- measurement ------------------------------------------------------
const measured: Record<string, number> = {};

const manifestPath = join(ROOT, "datasets", "manifest.json");
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    output: { file: string };
    sizes: { raw: number; gzip: number; brotli: number };
  };
  measured["dataset.rawBytes"] = manifest.sizes.raw;
  measured["dataset.gzipBytes"] = manifest.sizes.gzip;
  measured["dataset.brotliBytes"] = manifest.sizes.brotli;

  // Integrity: the committed blob must open with the shipped reader.
  const bin = readFileSync(join(ROOT, manifest.output.file));
  const ds = Dataset.open(
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer,
  );
  measured["dataset.speciesCount"] = ds.stats.speciesCount;
  measured["dataset.moveCount"] = ds.stats.moveCount;
  measured["dataset.evolutionCount"] = ds.stats.evolutionCount;
}

// The web shell is measured once, by build-web.ts, and reported here. The gate
// does not re-zip the artifacts: a passing gate must describe the same bytes
// the browser downloads.
const webStatsPath = join(ROOT, "web", "build-stats.json");
if (existsSync(webStatsPath)) {
  const stats = JSON.parse(readFileSync(webStatsPath, "utf8")) as {
    jsGzipBytes: number;
    cssGzipBytes: number;
    shellBytes: number;
    shellFiles: number;
  };
  measured["web.jsGzipBytes"] = stats.jsGzipBytes;
  measured["web.cssGzipBytes"] = stats.cssGzipBytes;
  measured["web.shellBytes"] = stats.shellBytes;
  measured["web.shellFiles"] = stats.shellFiles;
}

// Flow budgets are measured by scripts/measure-flows.ts against the real app
// and room server. CI sets REQUIRE_FLOWS=1 so a missing file fails the gate.
const FLOW_KEYS = [
  "flows.coldLoadCached.requests",
  "flows.queueWait10min.requests",
  "flows.raidTotal.bytes",
];
const REQUIRE_FLOWS = process.env.REQUIRE_FLOWS === "1";
const flowsPath = join(ROOT, "web", "flows-stats.json");
if (existsSync(flowsPath)) {
  try {
    const flows = JSON.parse(readFileSync(flowsPath, "utf8")) as Record<string, unknown>;
    for (const key of FLOW_KEYS) {
      const v = flows[key];
      if (typeof v === "number" && Number.isFinite(v)) measured[key] = v;
    }
  } catch {
    /* treated as missing below */
  }
}

// Benchmark budgets are measured by scripts/bench-efficiency.ts against the
// real built app. They are live measurements too, so a missing value is always
// a hard failure (the committed efficiency.json should exist; CI regenerates it).
// The key-to-field map lives in scripts/bench-keys.ts, shared with the check.
const efficiencyPath = join(ROOT, "benchmarks", "efficiency.json");
if (existsSync(efficiencyPath)) {
  try {
    const efficiency = JSON.parse(readFileSync(efficiencyPath, "utf8")) as {
      values?: Record<string, unknown>;
    };
    const values = efficiency.values ?? {};
    for (const [key, field] of BENCH_VALUES) {
      const v = values[field];
      if (typeof v === "number" && Number.isFinite(v)) measured[key] = v;
    }
  } catch {
    /* treated as missing below */
  }
}

// ---- compare ----------------------------------------------------------
type Row = { key: string; cap?: number; value?: number; baseline?: number; ok: boolean; note: string };
const rows: Row[] = [];
const isLive = (key: string): boolean => key.startsWith("flows.") || key.startsWith("bench.");

for (const [key, cap] of Object.entries(budget.caps)) {
  const value = measured[key];
  if (value === undefined) {
    const why = budget.pending[key] ?? "not measured";
    const isFlow = key.startsWith("flows.");
    const isBench = key.startsWith("bench.");
    const required = (REQUIRE_FLOWS && isFlow) || isBench;
    rows.push({
      key,
      cap,
      ok: !required,
      note: required
        ? isBench
          ? `MISSING benchmark measurement — run bun run bench:efficiency (${why})`
          : `MISSING flows measurement — run bun run measure:flows (${why})`
        : `PENDING (${why})`,
    });
    continue;
  }
  const base = budget.baseline[key];
  let ok = value <= cap;
  let note = ok ? "ok" : `OVER CAP by ${value - cap}`;
  // Flow counts and benchmark numbers are live measurements, not deterministic
  // artifacts: enforce their cap only. A browser's service-worker check or a
  // slow machine can move them without any app regression, so a baseline would
  // be a false gate.
  if (ok && base !== undefined && value > base && !isLive(key)) {
    ok = false;
    note = `REGRESSED +${value - base} over baseline`;
  }
  rows.push({ key, cap, value, baseline: base, ok, note });
}

// Integrity floors: a dataset with an empty species table would "pass" a size cap.
const floors: Array<[string, number]> = [
  ["dataset.speciesCount", 1000],
  ["dataset.moveCount", 300],
  // Standard evolution edges (base + shadow). A drop means the graph was lost.
  ["dataset.evolutionCount", 600],
  // A shell that shrank to nothing is not a win; it is a broken build.
  ["web.shellFiles", 4],
];
for (const [key, min] of floors) {
  const value = measured[key];
  if (value === undefined) continue;
  const ok = value >= min;
  rows.push({
    key,
    value,
    ok,
    note: ok ? "ok" : `BELOW FLOOR ${min} — dataset is truncated`,
  });
}

const width = Math.max(...rows.map((r) => r.key.length), 10);
console.log("resource budget\n");
console.log(
  `${"budget".padEnd(width)}  ${"cap".padStart(10)}  ${"value".padStart(10)}  ${"base".padStart(10)}  status`,
);
for (const r of rows) {
  const cap = r.cap === undefined ? "—" : String(r.cap);
  const value = r.value === undefined ? "—" : String(r.value);
  const base = r.baseline === undefined ? "—" : String(r.baseline);
  const status = r.ok ? `PASS ${r.note === "ok" ? "" : r.note}`.trimEnd() : `FAIL ${r.note}`;
  console.log(
    `${r.key.padEnd(width)}  ${cap.padStart(10)}  ${value.padStart(10)}  ${base.padStart(10)}  ${status}`,
  );
}

const failures = rows.filter((r) => !r.ok);
const pending = rows.filter((r) => r.note.startsWith("PENDING"));

if (UPDATE) {
  const next: BudgetFile = {
    ...budget,
    updated: new Date().toISOString().slice(0, 10),
    baseline: {
      ...budget.baseline,
      ...Object.fromEntries(
        rows
          .filter((r) => r.value !== undefined && !isLive(r.key))
          .map((r) => [r.key, r.value as number]),
      ),
    },
  };
  writeFileSync(BUDGET_PATH, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`\nbaseline updated (${Object.keys(next.baseline).length} entries)`);
}

console.log(
  `\n${rows.length - failures.length - pending.length} pass, ${pending.length} pending, ${failures.length} fail`,
);
if (pending.length > 0) {
  console.log(`pending: ${pending.map((p) => p.key).join(", ")}`);
}
if (failures.length > 0) {
  console.error("\nBudget gate failed. Shrink the artifact or raise the cap deliberately in budget.json.");
  process.exit(1);
}
