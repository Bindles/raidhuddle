/**
 * Fetches the licensed upstream game data into data/raw/ and records provenance.
 *
 * Four sources matter:
 *   - pvpoke gamemaster       species, base stats, movesets, PvP stats   ~940 KB  MIT
 *   - doctor moves enriched   PvE power/duration/energy                 ~116 KB  CC BY 4.0
 *   - doctor dataset          Japanese -> English move names             ~7.5 MB  CC BY 4.0
 *   - devcontrib master       CPM table, type chart, old PvE fallback   ~5.7 MB  MIT
 *
 * All are community extracts with an explicit licence, not Niantic APIs.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RAW_DIR = join(ROOT, "data", "raw");

const SOURCES = [
  {
    name: "pvpoke-gamemaster",
    url: "https://raw.githubusercontent.com/pvpoke/pvpoke/master/src/data/gamemaster.json",
    file: "pvpoke-gamemaster.json",
  },
  {
    name: "doctor-moves-enriched",
    url: "https://cdn-r2.doctorpokegogo.com/MaxBattleSimulator/data/maxbattle/simulator/moves_enriched.json",
    file: "doctor-moves-enriched.json",
  },
  {
    name: "doctor-dataset",
    url: "https://cdn-r2.doctorpokegogo.com/dataset/pokego-dataset.json",
    file: "doctor-dataset.json",
  },
  {
    name: "devcontrib-master",
    url: "https://raw.githubusercontent.com/pokemongo-dev-contrib/pokemongo-game-master/master/versions/latest/V2_GAME_MASTER.json",
    file: "devcontrib-master.json",
  },
] as const;

mkdirSync(RAW_DIR, { recursive: true });

const manifest: Record<string, { url: string; bytes: number; sha256: string }> = {};

for (const source of SOURCES) {
  process.stdout.write(`fetch ${source.name} ... `);
  const res = await fetch(source.url);
  if (!res.ok) throw new Error(`${source.name}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const out = join(RAW_DIR, source.file);
  writeFileSync(out, buf);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  manifest[source.name] = { url: source.url, bytes: buf.length, sha256 };
  console.log(`${buf.length} bytes  sha256=${sha256.slice(0, 12)}`);
}

writeFileSync(
  join(RAW_DIR, "source.json"),
  `${JSON.stringify({ fetchedAt: new Date().toISOString(), sources: manifest }, null, 2)}\n`,
);
console.log(`wrote ${join("data", "raw", "source.json")}`);
