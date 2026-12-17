/**
 * Pure release-gate rules shared by scripts/release-gate.ts and
 * pipeline/checks/release.ts. Keeping the rules in one place makes the gate
 * testable without touching files. This is not legal advice.
 */

export interface ReleaseBlocker {
  id: string;
  title: string;
  detail: string;
  evidence: string[];
}

export interface DistFiles {
  manifestText: string | null;
  indexText: string | null;
  swText: string | null;
  appText: string | null;
}

export interface ReleaseState {
  manifestText: string | null;
  indexText: string | null;
  iconText: string | null;
  pkgText: string | null;
  swText: string | null;
  rotationText: string | null;
  teamText: string | null;
  releaseText: string | null;
  noticesText: string | null;
  provenanceText: string | null;
  datasetManifestText: string | null;
  /** Present only when web/dist has been built; null means skip the built check. */
  dist?: DistFiles | null;
}

export const NAME_OPTIONS = ["RaidHuddle", "RaidLoom", "RaidQuorum", "RaidWisp", "RaidMosaic"] as const;

export const ALLOWED_SOURCES: Record<string, string> = {
  pvpoke: "MIT",
  doctorMoves: "CC-BY-4.0",
  doctorDataset: "CC-BY-4.0",
  devcontrib: "MIT",
};

export const FORBIDDEN_NAME = /pok[eé]mon|pok[eé]|pokego|\bpogo\b/i;

const NAME_EVIDENCE = [
  "https://support.pokemon.com/hc/en-us/articles/360000634094-Can-I-use-Pok%C3%A9mon-images-or-materials-",
  "https://www.pokemon.com/us/terms-of-use",
  "https://pokemon.gamespress.com/Media-Usage-Guidelines",
  "docs/RELEASE.md",
];

const DATA_EVIDENCE = [
  "https://github.com/pvpoke/pvpoke/blob/master/LICENSE",
  "https://doctorpokegogo.com/en/pokego-dataset",
  "https://creativecommons.org/licenses/by/4.0/",
  "https://github.com/pokemongo-dev-contrib/pokemongo-game-master/blob/master/LICENSE.md",
  "data/PROVENANCE.md",
];

export function parseChosenName(releaseText: string | null): string | null {
  const match = releaseText?.match(/Chosen name:\s*`([^`]+)`/);
  return match?.[1]?.trim() || null;
}

function parseJson<T>(text: string | null, label: string, reasons: string[]): T | null {
  if (text === null) {
    reasons.push(`${label} is missing`);
    return null;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    reasons.push(`${label} is not valid JSON`);
    return null;
  }
}

function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export interface NameEvaluation {
  reasons: string[];
  chosenName: string | null;
  manifestName: string;
  cachePrefix: string;
}

export function evaluateName(state: ReleaseState): NameEvaluation {
  const reasons: string[] = [];
  const manifest = parseJson<{ name?: unknown; short_name?: unknown }>(
    state.manifestText,
    "web/manifest.webmanifest",
    reasons,
  );
  const manifestName = typeof manifest?.name === "string" ? manifest.name.trim() : "";
  const shortName = typeof manifest?.short_name === "string" ? manifest.short_name.trim() : "";
  if (manifest && !manifestName) reasons.push("manifest name is empty");
  if (manifest && shortName !== manifestName) {
    reasons.push("manifest short_name does not match name");
  }

  const release = state.releaseText ?? "";
  if (state.releaseText === null) reasons.push("docs/RELEASE.md is missing");
  const chosenName = parseChosenName(state.releaseText);
  if (!chosenName) {
    reasons.push("docs/RELEASE.md has no `Chosen name: `...`` line");
  } else if (!(NAME_OPTIONS as readonly string[]).includes(chosenName)) {
    reasons.push(`chosen name ${JSON.stringify(chosenName)} is not in the documented option list`);
  }
  if (chosenName && manifestName && manifestName !== chosenName) {
    reasons.push(`manifest name ${JSON.stringify(manifestName)} does not match chosen name ${JSON.stringify(chosenName)}`);
  }

  const expectedName = chosenName ?? manifestName;
  const slug = slugOf(expectedName);
  const cachePrefix = `${slug}-`;

  const title = state.indexText?.match(/<title>([^<]*)<\/title>/)?.[1]?.trim() ?? "";
  if (!title) reasons.push("web/index.html has no title");
  else if (expectedName && title !== expectedName) {
    reasons.push(`index title ${JSON.stringify(title)} does not match ${JSON.stringify(expectedName)}`);
  }

  const aria = state.iconText?.match(/aria-label="([^"]*)"/)?.[1]?.trim() ?? "";
  if (!aria) reasons.push("web/icon.svg has no aria-label");
  else if (expectedName && aria !== expectedName) {
    reasons.push(`icon aria-label ${JSON.stringify(aria)} does not match ${JSON.stringify(expectedName)}`);
  }

  const pkg = parseJson<{ name?: unknown }>(state.pkgText, "package.json", reasons);
  const pkgName = typeof pkg?.name === "string" ? pkg.name.trim() : "";
  if (pkg && !pkgName) reasons.push("package.json name is empty");
  else if (expectedName && pkgName !== expectedName.toLowerCase()) {
    reasons.push(`package.json name ${JSON.stringify(pkgName)} does not match ${JSON.stringify(expectedName.toLowerCase())}`);
  }

  if (!cachePrefix || !state.swText?.includes(`const CACHE = \`${cachePrefix}`)) {
    reasons.push(`web/sw.js cache prefix is not ${JSON.stringify(cachePrefix)}`);
  }
  if (!slug || !state.rotationText?.includes(`"${slug}:rotation"`)) {
    reasons.push(`web/src/rotation.ts does not use storage key ${JSON.stringify(`${slug}:rotation`)}`);
  }
  if (!slug || !state.teamText?.includes(`"${slug}:team"`)) {
    reasons.push(`web/src/team.ts does not use storage key ${JSON.stringify(`${slug}:team`)}`);
  }

  const surfaces: Array<[string, string]> = [
    ["manifest name", manifestName],
    ["manifest short_name", shortName],
    ["index title", title],
    ["icon aria-label", aria],
    ["package.json name", pkgName],
    ["service worker cache prefix", cachePrefix],
    ["chosen name", chosenName ?? ""],
  ];
  for (const [label, value] of surfaces) {
    if (value && FORBIDDEN_NAME.test(value)) {
      reasons.push(`forbidden Pokémon-derived wording in ${label}: ${JSON.stringify(value)}`);
    }
  }

  if (!release.includes("`name-trademark`")) reasons.push("docs/RELEASE.md does not record the name-trademark decision");
  for (const option of NAME_OPTIONS) {
    if (!release.includes(option)) reasons.push(`docs/RELEASE.md does not list name option ${option}`);
  }
  if (!/preliminary screen/i.test(release)) reasons.push("docs/RELEASE.md does not record the preliminary name screen");
  if (!/formal trademark clearance/i.test(release)) {
    reasons.push("docs/RELEASE.md does not state that formal trademark clearance is still required");
  }
  if (!/not legal advice/i.test(release)) reasons.push("docs/RELEASE.md should state it is not legal advice");

  if (state.dist) {
    const dist = state.dist;
    const distManifest = parseJson<{ name?: unknown; short_name?: unknown }>(
      dist.manifestText,
      "web/dist/manifest.webmanifest",
      reasons,
    );
    const distName = typeof distManifest?.name === "string" ? distManifest.name.trim() : "";
    const distShort = typeof distManifest?.short_name === "string" ? distManifest.short_name.trim() : "";
    if (expectedName && distName !== expectedName) {
      reasons.push(`built manifest name ${JSON.stringify(distName)} does not match ${JSON.stringify(expectedName)}`);
    }
    if (expectedName && distShort !== expectedName) {
      reasons.push(`built manifest short_name ${JSON.stringify(distShort)} does not match ${JSON.stringify(expectedName)}`);
    }
    const distTitle = dist.indexText?.match(/<title>([^<]*)<\/title>/)?.[1]?.trim() ?? "";
    if (expectedName && distTitle !== expectedName) {
      reasons.push(`built index title ${JSON.stringify(distTitle)} does not match ${JSON.stringify(expectedName)}`);
    }
    if (cachePrefix && !dist.swText?.includes(`const CACHE = \`${cachePrefix}`)) {
      reasons.push(`built sw.js cache prefix is not ${JSON.stringify(cachePrefix)}`);
    }
    for (const [label, text] of [
      ["built manifest", dist.manifestText],
      ["built index", dist.indexText],
      ["built service worker", dist.swText],
      ["built app bundle", dist.appText],
    ] as Array<[string, string | null]>) {
      if (text && (/pokegox/i.test(text) || (label !== "built app bundle" && FORBIDDEN_NAME.test(text)))) {
        reasons.push(`${label} contains old or forbidden app-name wording`);
      }
    }
  }

  return { reasons, chosenName, manifestName, cachePrefix };
}

export interface DataEvaluation {
  reasons: string[];
  sources: string[];
}

export function evaluateData(state: ReleaseState): DataEvaluation {
  const reasons: string[] = [];
  const dataset = parseJson<{ source?: Record<string, { licence?: unknown }> }>(
    state.datasetManifestText,
    "datasets/manifest.json",
    reasons,
  );
  const source = dataset?.source ?? {};
  const sources = Object.keys(source);
  if (dataset && dataset.source === undefined) reasons.push("datasets/manifest.json has no source block");
  for (const [name, src] of Object.entries(source)) {
    if (!(name in ALLOWED_SOURCES)) {
      reasons.push(`dataset source ${JSON.stringify(name)} is not on the licensed allow-list`);
    } else if (src.licence !== ALLOWED_SOURCES[name]) {
      reasons.push(
        `dataset source ${name} has licence ${JSON.stringify(src.licence)}, expected ${JSON.stringify(ALLOWED_SOURCES[name])}`,
      );
    }
  }
  for (const [name, licence] of Object.entries(ALLOWED_SOURCES)) {
    if (!(name in source)) reasons.push(`licensed dataset source ${name} (${licence}) is missing from the manifest`);
  }

  const notices = state.noticesText ?? "";
  const provenance = state.provenanceText ?? "";
  const release = state.releaseText ?? "";
  if (state.noticesText === null) reasons.push("THIRD_PARTY_NOTICES.md is missing");
  if (!/MIT License/.test(notices)) reasons.push("THIRD_PARTY_NOTICES.md is missing the MIT License text");
  if (!/Copyright \(c\) 2019 pvpoke/.test(notices)) reasons.push("THIRD_PARTY_NOTICES.md is missing the PvPoke copyright line");
  if (!/Copyright \(c\) 2016 Livio Brunner/.test(notices)) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing the pokemongo-dev-contrib copyright line");
  }
  if ((notices.match(/Permission is hereby granted, free of charge/g) ?? []).length < 2) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing full MIT permission text for both MIT sources");
  }
  if ((notices.match(/THE SOFTWARE IS PROVIDED "AS IS"/g) ?? []).length < 2) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing full MIT warranty text for both MIT sources");
  }
  if (!/doctorpokegogo\.com/.test(notices) || !/CC BY 4\.0/.test(notices) || !/modified|changes made/i.test(notices)) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing the Doctor Pokegogo CC BY 4.0 attribution or modification note");
  }
  if (!/creativecommons\.org\/licenses\/by\/4\.0/.test(notices)) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing the CC BY 4.0 licence link");
  }
  if (!/Pokémon GO evaluation data by doctorpokegogo\.com \(https:\/\/doctorpokegogo\.com\/\), CC BY 4\.0\./.test(notices)) {
    reasons.push("THIRD_PARTY_NOTICES.md is missing the requested Doctor Pokegogo credit line");
  }
  if (!/PokeMiners data is not\s+used/i.test(notices)) {
    reasons.push("THIRD_PARTY_NOTICES.md should state that PokeMiners data is not used");
  }

  if (state.provenanceText === null) reasons.push("data/PROVENANCE.md is missing");
  if (!/evolution/i.test(provenance) || !/candy/i.test(provenance)) {
    reasons.push("data/PROVENANCE.md must describe evolution chains and candy costs");
  }
  if (!/community snapshot/i.test(provenance) || !/data\/ROTATION\.md/.test(provenance)) {
    reasons.push("data/PROVENANCE.md does not describe the community rotation snapshot or link data/ROTATION.md");
  }
  if (!/THIRD_PARTY_NOTICES\.md/.test(provenance) || !/docs\/RELEASE\.md/.test(provenance)) {
    reasons.push("data/PROVENANCE.md does not point at the notices and release docs");
  }
  if (!/MIT/.test(provenance) || !/CC BY 4\.0/.test(provenance)) {
    reasons.push("data/PROVENANCE.md licence facts incomplete");
  }
  if (!/pvpoke/i.test(provenance) || !/doctorpokegogo/i.test(provenance) || !/pokemongo-dev-contrib/.test(provenance)) {
    reasons.push("data/PROVENANCE.md must name all three licensed sources");
  }
  if (!/cleared for redistribution/i.test(provenance)) {
    reasons.push("data/PROVENANCE.md must state the licence is cleared");
  }
  if (/no pvp rank tables/i.test(provenance)) reasons.push("PROVENANCE.md still claims there are no PvP rank tables");
  if (/not clearly allowed/i.test(provenance) || /no licen[cs]e found/i.test(provenance)) {
    reasons.push("PROVENANCE.md still records an open licence blocker");
  }

  if (!release.includes("`data-licence`")) reasons.push("docs/RELEASE.md does not record the data-licence decision");
  if (!/CC BY 4\.0/.test(release) || !/MIT/.test(release)) reasons.push("docs/RELEASE.md missing licence names");
  if (!/pvpoke/i.test(release) || !/doctorpokegogo/i.test(release) || !/pokemongo-dev-contrib/.test(release)) {
    reasons.push("docs/RELEASE.md must name all three licensed sources");
  }
  if (!/no longer uses PokeMiners|PokeMiners dump had no licence/i.test(release)) {
    reasons.push("docs/RELEASE.md must explain the PokeMiners removal");
  }
  if (!/licensed replacement path/i.test(release)) {
    reasons.push("docs/RELEASE.md must describe the licensed replacement path");
  }

  return { reasons, sources };
}

export interface ReleaseEvaluation {
  blockers: ReleaseBlocker[];
  chosenName: string | null;
  manifestName: string;
  cachePrefix: string;
  sources: string[];
}

export function evaluateRelease(state: ReleaseState): ReleaseEvaluation {
  const name = evaluateName(state);
  const data = evaluateData(state);
  const blockers: ReleaseBlocker[] = [];
  if (name.reasons.length > 0) {
    blockers.push({
      id: "name-trademark",
      title: "App name is not cleared for release",
      detail: name.reasons.join("; "),
      evidence: NAME_EVIDENCE,
    });
  }
  if (data.reasons.length > 0) {
    blockers.push({
      id: "data-licence",
      title: "Data licence not cleared for redistribution",
      detail: data.reasons.join("; "),
      evidence: DATA_EVIDENCE,
    });
  }
  return {
    blockers,
    chosenName: name.chosenName,
    manifestName: name.manifestName,
    cachePrefix: name.cachePrefix,
    sources: data.sources,
  };
}
