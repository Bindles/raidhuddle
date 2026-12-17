/**
 * Narrow checks for the licence, name and release-gate rules.
 *
 *   bun pipeline/checks/release.ts
 *
 * The gate and this check share scripts/release-rules.ts. Besides the current
 * cleared state, these tests exercise negative cases so the gate cannot
 * silently pass a name mismatch, a Pokémon-derived name, an unknown source or
 * a missing credit line.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_SOURCES,
  NAME_OPTIONS,
  evaluateData,
  evaluateName,
  evaluateRelease,
  type ReleaseState,
} from "../../scripts/release-rules";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const failures: string[] = [];
let checks = 0;
const check = (ok: boolean, msg: string): void => {
  checks++;
  if (!ok) failures.push(msg);
};

function read(rel: string): string | null {
  const path = join(ROOT, rel);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

const distManifest = read("web/dist/manifest.webmanifest");
const baseState: ReleaseState = {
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
  dist:
    distManifest === null
      ? null
      : {
          manifestText: distManifest,
          indexText: read("web/dist/index.html"),
          swText: read("web/dist/sw.js"),
          appText: read("web/dist/app.js"),
        },
};

// ---- current state ---------------------------------------------------------
const current = evaluateRelease(baseState);
check(current.blockers.length === 0, `current state must have 0 blockers: ${current.blockers.map((b) => b.detail).join(" | ")}`);
const chosen = current.chosenName;
check(typeof chosen === "string" && chosen.length > 0, "docs/RELEASE.md must record a chosen name");
check(chosen !== null && (NAME_OPTIONS as readonly string[]).includes(chosen), "chosen name must be one of the documented options");
check(current.manifestName === chosen, "shipped manifest name must equal the chosen name");
check(
  Object.keys(ALLOWED_SOURCES).sort().join(",") === [...current.sources].sort().join(","),
  "manifest sources must be exactly the licensed allow-list",
);
check(distManifest === null || current.blockers.length === 0, "built web/dist must match the chosen name when present");
check(existsSync(join(ROOT, "scripts", "release-gate.ts")), "scripts/release-gate.ts is missing");

if (chosen !== null) {
  const other = NAME_OPTIONS.find((option) => option !== chosen) ?? "RaidLoom";
  const otherSlug = other.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const currentSlug = chosen.toLowerCase().replace(/[^a-z0-9]+/g, "");

  // ---- negative: surfaces renamed but docs still say the old chosen name ---
  const mismatch: ReleaseState = {
    ...baseState,
    manifestText: baseState.manifestText?.replaceAll(chosen, other) ?? null,
    indexText: baseState.indexText?.replaceAll(chosen, other) ?? null,
    iconText: baseState.iconText?.replaceAll(chosen, other) ?? null,
    pkgText: baseState.pkgText?.replaceAll(currentSlug, otherSlug) ?? null,
    swText: baseState.swText?.replaceAll(`${currentSlug}-`, `${otherSlug}-`) ?? null,
    rotationText: baseState.rotationText?.replaceAll(`"${currentSlug}:`, `"${otherSlug}:`) ?? null,
    teamText: baseState.teamText?.replaceAll(`"${currentSlug}:`, `"${otherSlug}:`) ?? null,
    dist: baseState.dist
      ? {
          manifestText: baseState.dist.manifestText?.replaceAll(chosen, other) ?? null,
          indexText: baseState.dist.indexText?.replaceAll(chosen, other) ?? null,
          swText: baseState.dist.swText?.replaceAll(`${currentSlug}-`, `${otherSlug}-`) ?? null,
          appText: baseState.dist.appText,
        }
      : null,
  };
  const mismatchEval = evaluateName(mismatch);
  check(
    mismatchEval.reasons.some((reason) => reason.includes("does not match chosen name")),
    "rules must reject shipped surfaces that disagree with the documented chosen name",
  );
  check(
    evaluateRelease(mismatch).blockers.some((blocker) => blocker.id === "name-trademark"),
    "evaluateRelease must report name-trademark for a chosen-name mismatch",
  );

  // ---- negative: a Pokémon-derived name -----------------------------------
  const badName = "PokemonGo";
  const forbidden: ReleaseState = {
    ...baseState,
    manifestText: baseState.manifestText?.replaceAll(chosen, badName) ?? null,
    indexText: baseState.indexText?.replaceAll(chosen, badName) ?? null,
    iconText: baseState.iconText?.replaceAll(chosen, badName) ?? null,
    pkgText: baseState.pkgText?.replaceAll(currentSlug, badName.toLowerCase()) ?? null,
    swText: baseState.swText?.replaceAll(`${currentSlug}-`, `${badName.toLowerCase()}-`) ?? null,
    releaseText: baseState.releaseText?.replace(/Chosen name:\s*`[^`]+`/, `Chosen name: \`${badName}\``) ?? null,
    dist: baseState.dist
      ? {
          manifestText: baseState.dist.manifestText?.replaceAll(chosen, badName) ?? null,
          indexText: baseState.dist.indexText?.replaceAll(chosen, badName) ?? null,
          swText: baseState.dist.swText?.replaceAll(`${currentSlug}-`, `${badName.toLowerCase()}-`) ?? null,
          appText: baseState.dist.appText,
        }
      : null,
  };
  const forbiddenEval = evaluateName(forbidden);
  check(
    forbiddenEval.reasons.some((reason) => /forbidden Pokémon-derived wording/i.test(reason)),
    "rules must reject a Pokémon-derived name",
  );
}

// ---- negative: dataset source allow-list and credit line -------------------
let dataset: { source?: Record<string, { licence?: unknown }> } = {};
try {
  dataset = JSON.parse(baseState.datasetManifestText ?? "{}") as typeof dataset;
} catch {
  dataset = {};
}
const unknownSource: ReleaseState = {
  ...baseState,
  datasetManifestText: JSON.stringify({ ...dataset, source: { ...(dataset.source ?? {}), pokeminers: { licence: "none" } } }),
};
check(
  evaluateData(unknownSource).reasons.some((reason) => reason.includes("not on the licensed allow-list")),
  "rules must reject an unknown dataset source",
);
const wrongLicence = {
  ...dataset,
  source: { ...(dataset.source ?? {}), pvpoke: { ...(dataset.source?.pvpoke ?? {}), licence: "CC-BY-4.0" } },
};
check(
  evaluateData({ ...baseState, datasetManifestText: JSON.stringify(wrongLicence) }).reasons.some((reason) =>
    reason.includes("has licence"),
  ),
  "rules must reject a source with the wrong licence",
);
const missingCredit: ReleaseState = {
  ...baseState,
  noticesText: baseState.noticesText?.replace("Pokémon GO evaluation data by doctorpokegogo.com", "Data by doctorpokegogo.com") ?? null,
};
check(
  evaluateData(missingCredit).reasons.some((reason) => reason.includes("requested Doctor Pokegogo credit line")),
  "rules must require the exact Doctor Pokegogo credit line",
);
check(
  evaluateData({ ...baseState, noticesText: null }).reasons.some((reason) => reason.includes("THIRD_PARTY_NOTICES.md is missing")),
  "rules must reject missing notices",
);
const missingEvolution = {
  ...baseState,
  provenanceText:
    baseState.provenanceText?.replace(/evolution/gi, "lineage").replace(/candy/gi, "sweet") ?? null,
};
check(
  evaluateData(missingEvolution).reasons.some((reason) =>
    reason.includes("evolution chains and candy costs"),
  ),
  "rules must require data/PROVENANCE.md to describe evolution chains and candy costs",
);

// ---- gate binary: cleared path --------------------------------------------
function runGate(extra: string[]): { code: number; out: string; err: string } {
  const proc = Bun.spawnSync([process.execPath, join(ROOT, "scripts", "release-gate.ts"), ...extra], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

const normal = runGate([]);
check(normal.code === 0, `release gate normal run must exit 0, got ${normal.code}`);
check(!/^BLOCKED: /m.test(normal.out), "release gate normal run should have no BLOCKED lines");
check(/cleared for repository gate \(no open blockers\)/.test(normal.out), "release gate should report the repository gate cleared");
check(chosen !== null && normal.out.includes(`name: ${chosen}`), "release gate output should name the chosen name");
check(
  current.sources.every((source) => normal.out.includes(source)),
  "release gate output should list all licensed sources",
);

const strict = runGate(["--release"]);
check(strict.code === 0, `release gate --release must exit 0 when cleared, got ${strict.code}`);
check(!/BLOCKED: /.test(strict.out), "release gate --release should have no BLOCKED lines");

if (failures.length > 0) {
  console.error(`release checks failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`release checks: OK (${checks} checks) — ${chosen} name, licensed sources, notices, provenance and gate rules`);
