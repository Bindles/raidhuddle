/**
 * Release gate for public distribution.
 *
 *   bun scripts/release-gate.ts             print blockers, exit 0 (CI warning)
 *   bun scripts/release-gate.ts --release   exit 1 while any blocker is open
 *
 * The gate reads the actual repository state and applies the shared rules in
 * scripts/release-rules.ts. It blocks if the shipped name differs from the
 * `Chosen name` in docs/RELEASE.md, still uses Pokémon-derived wording, if any
 * app surface or built output disagrees, if a dataset source is not on the
 * licensed allow-list, or if the required notices are missing. Clearing the
 * repository gate is not legal sign-off. This is not legal advice.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateRelease, type DistFiles, type ReleaseState } from "./release-rules";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function read(rel: string): string | null {
  const path = join(ROOT, rel);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

const distManifest = read("web/dist/manifest.webmanifest");
const dist: DistFiles | null =
  distManifest === null
    ? null
    : {
        manifestText: distManifest,
        indexText: read("web/dist/index.html"),
        swText: read("web/dist/sw.js"),
        appText: read("web/dist/app.js"),
      };

const state: ReleaseState = {
  manifestText: read("web/manifest.webmanifest"),
  indexText: read("web/index.html"),
  iconText: read("web/icon.svg"),
  pkgText: read("package.json"),
  swText: read("web/sw.js"),
  rotationText: read("web/src/rotation.ts"),
  teamText: read("web/src/team.ts"),
  releaseText: read("docs/RELEASE.md"),
  noticesText: read("THIRD_PARTY_NOTICES.md"),
  provenanceText: read("data/PROVENANCE.md"),
  datasetManifestText: read("datasets/manifest.json"),
  dist,
};

const { blockers, chosenName, sources } = evaluateRelease(state);
const RELEASE = process.argv.includes("--release");

console.log(`release gate: ${blockers.length} open blocker${blockers.length === 1 ? "" : "s"}`);
if (blockers.length === 0) {
  console.log(
    `  name: ${chosenName} (preliminary screen recorded; formal trademark clearance remains an owner checklist item)`,
  );
  console.log(`  data: licensed sources [${sources.join(", ")}]`);
  console.log("  note: repository gate only; it does not replace legal sign-off");
  console.log("release gate: cleared for repository gate (no open blockers)");
  process.exit(0);
}

for (const b of blockers) {
  console.log(`BLOCKED: ${b.id} — ${b.title}`);
  console.log(`  ${b.detail}`);
  for (const url of b.evidence) console.log(`  evidence: ${url}`);
}

console.log("");
console.log("See docs/RELEASE.md for the selected name, licensed data sources and the pre-release checklist.");
console.log("Re-check before release: bun scripts/release-gate.ts --release");

if (RELEASE) {
  console.error("\nrelease gate FAILED: resolve every blocker in docs/RELEASE.md first.");
  process.exit(1);
}
process.exit(0);
