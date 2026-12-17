/**
 * Shared fixture for pipeline checks: opens the committed dataset once, so
 * every check does not copy the same manifest + blob loading code.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Dataset, type Move, type Species } from "../src/dataset/reader";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** Opens the committed dataset from `datasets/manifest.json` + its output file. */
export function loadDataset(): Dataset {
  const manifestPath = join(ROOT, "datasets", "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error("datasets/manifest.json is missing — run build:dataset first");
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { output: { file: string } };
  const bin = readFileSync(join(ROOT, manifest.output.file));
  return Dataset.open(
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer,
  );
}

/** All moves in the dataset, keyed by move id. */
export function moveMap(ds: Dataset): Map<string, Move> {
  const map = new Map<string, Move>();
  for (let i = 0; i < ds.stats.moveCount; i++) {
    const m = ds.moveAt(i);
    map.set(m.id, m);
  }
  return map;
}

/** Looks up one species by id; throws when the dataset has no such id. */
export function findSpecies(ds: Dataset, id: string): Species {
  for (let i = 0; i < ds.stats.speciesCount; i++) {
    const s = ds.speciesAt(i);
    if (s.id === id) return s;
  }
  throw new Error(`species ${id} missing from dataset`);
}
