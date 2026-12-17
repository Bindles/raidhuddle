/**
 * Validates data/rotations.json against the committed dataset.
 *
 *   bun pipeline/rotation.ts            validate and report
 *   bun pipeline/rotation.ts --check    same, CI entry point
 *
 * Never fetches the network and never rewrites the data.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dataset } from "../src/dataset/reader";
import { freshness, parseRotation } from "../web/src/rotation";
import { ROOT, loadDataset } from "./fixture";

function fail(message: string): never {
  console.error(`rotation: FAILED — ${message}`);
  process.exit(1);
}

const rotationPath = join(ROOT, "data", "rotations.json");
const manifestPath = join(ROOT, "datasets", "manifest.json");

if (!existsSync(rotationPath)) fail("data/rotations.json is missing");
if (!existsSync(manifestPath)) fail("datasets/manifest.json is missing — run build:dataset first");

function parseOrFail(raw: unknown): ReturnType<typeof parseRotation> {
  try {
    return parseRotation(raw);
  } catch (err) {
    fail(String(err instanceof Error ? err.message : err));
  }
}

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(rotationPath, "utf8"));
} catch (err) {
  fail(`data/rotations.json is not valid JSON: ${String(err)}`);
}

const data = parseOrFail(raw);

let ds: Dataset;
try {
  ds = loadDataset();
} catch (err) {
  fail(`could not open the committed dataset: ${String(err)}`);
}

const known = new Set<string>();
for (let i = 0; i < ds.stats.speciesCount; i++) known.add(ds.speciesAt(i).id);

const problems: string[] = [];
for (const [i, entry] of data.entries.entries()) {
  if (!known.has(entry.speciesId)) {
    problems.push(`entries[${i}] ${entry.speciesId}: species id is not in the dataset`);
  }
}

const now = Date.now();
const fresh = freshness(data, now);
const live = data.entries.filter((e) => {
  const start = Date.parse(e.start);
  const end = Date.parse(e.end);
  return now >= start && now <= end;
}).length;

console.log(
  `rotation: ${data.source}${data.sourceName ? ` (${data.sourceName})` : ""}, updated ${data.updated}`,
);
console.log(
  `rotation: ${data.entries.length} entries, ${live} live now, ${data.entries.length - live} not live, ` +
    `${fresh.ageDays} day(s) old`,
);

if (problems.length > 0) {
  console.error("rotation: FAILED");
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}

console.log(`rotation: OK — all ${data.entries.length} species ids resolve in the dataset`);
