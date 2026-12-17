/**
 * M1 measurement harness.
 *
 * Answers the only two questions that matter for the dataset decision:
 *   1. how many bytes does it actually cost on the wire?
 *   2. how long does it actually take to open and read?
 *
 * Caveat printed with every run: this is a desktop JS runtime. A mid-range
 * phone is roughly 3-8x slower at the same work; M2 re-measures on device.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync, gzipSync } from "node:zlib";
import { Dataset } from "../src/dataset/reader";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestPath = join(ROOT, "datasets", "manifest.json");
if (!existsSync(manifestPath)) {
  console.error("no datasets/manifest.json — run `bun run build:dataset` first");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  output: { file: string };
};
const binPath = join(ROOT, manifest.output.file);
const bin = readFileSync(binPath);
const buffer = bin.buffer.slice(
  bin.byteOffset,
  bin.byteOffset + bin.byteLength,
) as ArrayBuffer;

function medianMs(iterations: number, fn: () => void, samples = 7): number {
  fn(); // warmup
  const runs: number[] = [];
  for (let s = 0; s < samples; s++) {
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) fn();
    runs.push((performance.now() - t0) / iterations);
  }
  runs.sort((a, b) => a - b);
  return runs[Math.floor(runs.length / 2)] ?? 0;
}

// ---- naive-JSON comparator --------------------------------------------
const rawText = readFileSync(join(ROOT, "data", "raw", "pvpoke-gamemaster.json"), "utf8");
const gm = JSON.parse(rawText) as {
  pokemon: Array<Record<string, unknown>>;
  moves: Array<Record<string, unknown>>;
};
const reduced = {
  pokemon: gm.pokemon.map((p) => {
    const stats = (p.baseStats ?? {}) as Record<string, number>;
    return {
      dex: p.dex,
      speciesId: p.speciesId,
      speciesName: p.speciesName,
      atk: stats.atk,
      def: stats.def,
      hp: stats.hp,
      types: p.types,
      fastMoves: p.fastMoves,
      chargedMoves: p.chargedMoves,
    };
  }),
  moves: gm.moves.map((m) => ({
    moveId: m.moveId,
    name: m.name,
    type: m.type,
    power: m.power,
    energy: m.energy,
    energyGain: m.energyGain,
    cooldown: m.cooldown,
    turns: m.turns,
  })),
};
const reducedText = JSON.stringify(reduced);
const jsonGzip = gzipSync(reducedText, { level: 9 }).length;
const jsonBrotli = brotliCompressSync(reducedText, {
  params: { 1: 11, 0: 22 },
}).length;

// ---- timings ----------------------------------------------------------
const ds = Dataset.open(buffer);
const openMs = medianMs(200, () => void Dataset.open(buffer));
const brotliBin = brotliCompressSync(bin, { params: { 1: 11, 0: 22 } });
const decodeMs = medianMs(20, () => void brotliDecompressSync(brotliBin));
const jsonParseMs = medianMs(20, () => void JSON.parse(reducedText));

const LOOKUPS = 20_000;
const n = ds.stats.speciesCount;
const lookupMs = medianMs(10, () => {
  for (let i = 0; i < LOOKUPS; i++) {
    const s = ds.speciesAt((i * 7919) % n);
    if (s.dex === 0) throw new Error("bad row");
  }
});

// A stand-in for the precompute the client must do offline: every legal
// fast+charged pair per species. Toy scoring, not real damage maths.
const pairsMs = medianMs(5, () => {
  const c = ds.columns;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const fs = c.fastStart[i] ?? 0;
    const fc = c.fastCount[i] ?? 0;
    const cs = c.chargedStart[i] ?? 0;
    const cc = c.chargedCount[i] ?? 0;
    for (let a = 0; a < fc; a++) {
      const f = c.moveIndices[fs + a] ?? 0;
      const fGain = c.moveEnergyGain[f] ?? 0;
      const fPow = c.movePowerPvp[f] ?? 0;
      for (let b = 0; b < cc; b++) {
        const ch = c.moveIndices[cs + b] ?? 0;
        const cost = -(c.moveEnergyPvp[ch] ?? 0);
        const cpow = c.movePowerPvp[ch] ?? 0;
        const score =
          cost > 0 ? (fPow * (cost / Math.max(1, fGain)) + cpow) / 2 : fPow + cpow;
        if (score > acc) acc = score;
      }
    }
  }
});

const kb = (b: number): string => (b / 1024).toFixed(2);
const ms = (v: number): string => v.toFixed(4);
const ratio = reducedText.length / bin.length;

console.log("PGX1 dataset — measured\n");
console.log("payload");
console.log(`  pgx1 raw                ${String(bin.length).padStart(8)} B  ${kb(bin.length).padStart(7)} KB`);
console.log(`  pgx1 brotli             ${String(decodeBytes()).padStart(8)} B  ${kb(decodeBytes()).padStart(7)} KB`);
console.log(`  naive json raw          ${String(reducedText.length).padStart(8)} B  ${kb(reducedText.length).padStart(7)} KB`);
console.log(`  naive json gzip         ${String(jsonGzip).padStart(8)} B  ${kb(jsonGzip).padStart(7)} KB`);
console.log(`  naive json brotli       ${String(jsonBrotli).padStart(8)} B  ${kb(jsonBrotli).padStart(7)} KB`);
console.log(`  raw ratio               ${ratio.toFixed(2)}x smaller before compression`);
console.log(`  brotli ratio            ${(jsonBrotli / decodeBytes()).toFixed(2)}x smaller than naive json+brotli`);
console.log(`  emitted blob            ${manifest.output.file}`);
console.log(`  counts                  ${n} species, ${ds.stats.moveCount} moves, ${ds.stats.stringCount} strings`);
console.log("\nlatency (desktop runtime — phone will be ~3-8x slower)");
console.log(`  Dataset.open()          ${ms(openMs)} ms`);
console.log(`  brotli decode (native)  ${ms(decodeMs)} ms`);
console.log(`  JSON.parse (naive)      ${ms(jsonParseMs)} ms`);
console.log(`  ${LOOKUPS} random rows      ${ms(lookupMs)} ms   (${ms((lookupMs / LOOKUPS) * 1000)} us/row)`);
console.log(`  ${n} species, all pairs  ${ms(pairsMs)} ms   (offline precompute)`);
console.log(`  cold path: decode+open  ${ms(decodeMs + openMs)} ms`);

function decodeBytes(): number {
  return brotliBin.length;
}
