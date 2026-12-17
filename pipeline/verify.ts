/**
 * Round-trip verification: every field the pipeline wrote must read back
 * identical to the upstream dumps. A packing format that is small and fast but
 * wrong is worse than JSON.
 *
 *   bun pipeline/verify.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TYPES, cpmHalfLevel } from "../src/dataset/format";
import type { Move } from "../src/dataset/reader";
import { computeCp, computeHp } from "../src/dataset/cp";
import { solveIv } from "../web/src/iv";
import { bestSpreads, rankSpread } from "../web/src/pvp";
import { bestMovesets, rankCounters } from "../web/src/counters";
import { ROOT, loadDataset } from "./fixture";
import { SUPPLEMENTAL_EVOLUTIONS } from "./evolution-supplement";

interface RawPokemon {
  dex?: number;
  speciesId?: string;
  speciesName?: string;
  baseStats?: { atk?: number; def?: number; hp?: number };
  types?: string[];
  fastMoves?: string[];
  chargedMoves?: string[];
  level25CP?: number;
  thirdMoveCost?: number;
  buddyDistance?: number;
  released?: boolean;
  family?: { parent?: string; evolutions?: string[] };
}

interface RawMove {
  moveId?: string;
  name?: string;
  type?: string;
  power?: number;
  energy?: number;
  energyGain?: number;
  cooldown?: number;
  turns?: number;
}

interface GameMasterEntry {
  templateId?: string;
  data?: {
    moveSettings?: {
      movementId?: string | number;
      power?: number;
      durationMs?: number;
      energyDelta?: number;
    };
    playerLevel?: { cpMultiplier?: number[] };
    typeEffective?: { attackType?: string; attackScalar?: number[] };
    pokemonSettings?: {
      pokemonId?: string;
      form?: string;
      evolutionBranch?: Array<{
        evolution?: string;
        form?: string;
        candyCost?: number;
        temporaryEvolution?: string;
      }>;
    };
  };
}

interface DoctorMove {
  name_ja?: string;
  power?: number;
  duration_ms?: number;
  energy_bars?: number | null;
  eps?: number;
}

interface DoctorRecommendation {
  fast_name_en?: string;
  fast_name_ja?: string;
  charge_name_en?: string;
  charge_name_ja?: string;
  charge1_name_en?: string;
  charge1_name_ja?: string;
  charge2_name_en?: string;
  charge2_name_ja?: string;
}

interface DoctorRecord {
  raid?: { recommendation?: DoctorRecommendation | null };
  gym?: { recommendation?: DoctorRecommendation | null };
  rocket?: { recommendation?: DoctorRecommendation | null };
  pvp?: { leagues?: Record<string, { recommendation?: DoctorRecommendation | null }> };
}

// data/raw is gitignored, so a clean checkout has no upstream dumps. Full
// round-trip runs when they exist; otherwise the verifier still checks every
// dataset-only invariant (IV solver, league spreads, ranks, movesets, counter
// canary) against the committed blob.
const rawPvpoke = join(ROOT, "data", "raw", "pvpoke-gamemaster.json");
const rawDoctorMoves = join(ROOT, "data", "raw", "doctor-moves-enriched.json");
const rawDoctorDataset = join(ROOT, "data", "raw", "doctor-dataset.json");
const rawDev = join(ROOT, "data", "raw", "devcontrib-master.json");
// `--dataset-only` forces the same code path a clean checkout takes.
const DATASET_ONLY = process.argv.includes("--dataset-only");
const hasRaw =
  !DATASET_ONLY &&
  existsSync(rawPvpoke) &&
  existsSync(rawDoctorMoves) &&
  existsSync(rawDoctorDataset) &&
  existsSync(rawDev);
const gm: { pokemon: RawPokemon[]; moves: RawMove[] } = hasRaw
  ? (JSON.parse(readFileSync(rawPvpoke, "utf8")) as { pokemon: RawPokemon[]; moves: RawMove[] })
  : { pokemon: [], moves: [] };
const doctorMoves: { fast?: DoctorMove[]; charge?: DoctorMove[] } = hasRaw
  ? (JSON.parse(readFileSync(rawDoctorMoves, "utf8")) as { fast?: DoctorMove[]; charge?: DoctorMove[] })
  : {};
const doctorDataset: { records?: DoctorRecord[] } = hasRaw
  ? (JSON.parse(readFileSync(rawDoctorDataset, "utf8")) as { records?: DoctorRecord[] })
  : {};
const master: GameMasterEntry[] = hasRaw
  ? ((JSON.parse(readFileSync(rawDev, "utf8")) as { template?: GameMasterEntry[] }).template ?? [])
  : [];

const ds = loadDataset();

const failures: string[] = [];
const fail = (msg: string): void => {
  if (failures.length < 20) failures.push(msg);
};

// ---- game master extracts (rebuilt independently of the builder) ------
const pveMoves = new Map<string, { power: number; durationMs: number; energyDelta: number }>();
const normMoveKey = (id: string): string => id.toUpperCase().replace(/[^A-Z0-9]/g, "");
let cpMultipliers: number[] = [];
const chartRows = new Map<string, number[]>();

const jaToEn = new Map<string, string>();
const pairs: Array<[keyof DoctorRecommendation, keyof DoctorRecommendation]> = [
  ["fast_name_en", "fast_name_ja"],
  ["charge_name_en", "charge_name_ja"],
  ["charge1_name_en", "charge1_name_ja"],
  ["charge2_name_en", "charge2_name_ja"],
];
for (const record of doctorDataset.records ?? []) {
  const recs: Array<DoctorRecommendation | null | undefined> = [
    record.raid?.recommendation,
    record.gym?.recommendation,
    record.rocket?.recommendation,
    ...Object.values(record.pvp?.leagues ?? {}).map((league) => league.recommendation),
  ];
  for (const rec of recs) {
    if (!rec) continue;
    for (const [enKey, jaKey] of pairs) {
      const en = rec[enKey];
      const ja = rec[jaKey];
      if (typeof en === "string" && typeof ja === "string") jaToEn.set(ja, en);
    }
  }
}
for (const move of [...(doctorMoves.fast ?? []), ...(doctorMoves.charge ?? [])]) {
  const ja = move.name_ja;
  if (!ja || ja.endsWith("+")) continue;
  const en = jaToEn.get(ja);
  const durationMs = move.duration_ms ?? 0;
  if (!en || durationMs <= 0) continue;
  const bars = typeof move.energy_bars === "number" && move.energy_bars > 0 ? move.energy_bars : 0;
  const energyDelta =
    bars > 0 ? -Math.round(100 / bars) : Math.round((move.eps ?? 0) * (durationMs / 1000));
  pveMoves.set(normMoveKey(en), {
    power: move.power ?? 0,
    durationMs,
    energyDelta,
  });
}
for (const entry of master) {
  const d = entry.data;
  if (!d) continue;
  const ms = d.moveSettings;
  if (ms) {
    const fromTemplate = entry.templateId?.match(/^V\d+_MOVE_(.+)$/)?.[1];
    const name = typeof ms.movementId === "string" ? ms.movementId : fromTemplate;
    if (name) {
      const rec = {
        power: ms.power ?? 0,
        durationMs: ms.durationMs ?? 0,
        energyDelta: ms.energyDelta ?? 0,
      };
      if (!pveMoves.has(normMoveKey(name))) pveMoves.set(normMoveKey(name), rec);
      if (fromTemplate && !pveMoves.has(normMoveKey(fromTemplate))) {
        pveMoves.set(normMoveKey(fromTemplate), rec);
      }
    }
  }
  if (d.playerLevel?.cpMultiplier) cpMultipliers = d.playerLevel.cpMultiplier;
  if (d.typeEffective?.attackType && d.typeEffective.attackScalar) {
    chartRows.set(d.typeEffective.attackType, d.typeEffective.attackScalar);
  }
}

const sorted = [...gm.pokemon].sort((a, b) => {
  const d = (a.dex ?? 0) - (b.dex ?? 0);
  return d !== 0 ? d : (a.speciesId ?? "").localeCompare(b.speciesId ?? "");
});

if (hasRaw && sorted.length !== ds.stats.speciesCount) {
  fail(`species count ${ds.stats.speciesCount} != ${sorted.length}`);
}

const sameSet = (a: string[], b: string[]): boolean => {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

let fieldChecks = 0;
for (let i = 0; i < Math.min(sorted.length, ds.stats.speciesCount); i++) {
  const src = sorted[i];
  const got = ds.speciesAt(i);
  if (!src) continue;
  const where = `${i}:${src.speciesId}`;

  const expect = {
    dex: src.dex ?? 0,
    name: src.speciesName ?? "",
    id: src.speciesId ?? "",
    type1: (src.types ?? ["normal"])[0] ?? "normal",
    type2: (src.types ?? [])[1] === "none" ? null : ((src.types ?? [])[1] ?? null),
    atk: src.baseStats?.atk ?? 0,
    def: src.baseStats?.def ?? 0,
    hp: src.baseStats?.hp ?? 0,
    level25cp: src.level25CP ?? 0,
    // Upstream has one `thirdMoveCost: false` (smeargle). Anything that is not
    // a number normalises to 0 stardust, which is the only sane reading.
    thirdMoveCost: typeof src.thirdMoveCost === "number" ? src.thirdMoveCost : 0,
    buddyDistanceKm: src.buddyDistance ?? 0,
    released: src.released !== false,
  };

  for (const [key, want] of Object.entries(expect)) {
    fieldChecks++;
    const have = (got as unknown as Record<string, unknown>)[key];
    if (have !== want) fail(`${where} ${key}: got ${String(have)} want ${String(want)}`);
  }

  if (!sameSet(got.fastMoves, src.fastMoves ?? [])) {
    fieldChecks++;
    fail(`${where} fastMoves: got [${got.fastMoves}] want [${src.fastMoves}]`);
  }
  if (!sameSet(got.chargedMoves, src.chargedMoves ?? [])) {
    fieldChecks++;
    fail(`${where} chargedMoves: got [${got.chargedMoves}] want [${src.chargedMoves}]`);
  }
}

// ---- moves ------------------------------------------------------------
const sortedMoves = [...gm.moves].sort((a, b) =>
  (a.moveId ?? "").localeCompare(b.moveId ?? ""),
);
if (hasRaw && sortedMoves.length !== ds.stats.moveCount) {
  fail(`move count ${ds.stats.moveCount} != ${sortedMoves.length}`);
}

const pveLookup = (
  id: string,
): { power: number; durationMs: number; energyDelta: number } | undefined => {
  const direct = pveMoves.get(normMoveKey(`${id}_FAST`)) ?? pveMoves.get(normMoveKey(id));
  if (direct) return direct;
  if (id.endsWith("_PLUS")) {
    const base = id.slice(0, -"_PLUS".length);
    return pveMoves.get(normMoveKey(`${base}_FAST`)) ?? pveMoves.get(normMoveKey(base));
  }
  return undefined;
};

let pveChecked = 0;
for (let i = 0; i < Math.min(sortedMoves.length, ds.stats.moveCount); i++) {
  const src = sortedMoves[i];
  const got = ds.moveAt(i);
  if (!src) continue;
  const where = `move ${i}:${src.moveId}`;
  const expect = {
    id: src.moveId ?? "",
    name: src.name ?? "",
    type: src.type ?? "",
    powerPvp: Math.max(0, Math.min(src.power ?? 0, 0xff)),
    energyPvp: Math.max(-128, Math.min(src.energy ?? 0, 127)),
    energyGain: Math.max(0, Math.min(src.energyGain ?? 0, 0xff)),
    cooldownMs: Math.min(src.cooldown ?? 0, 0xffff),
    turns: src.turns ?? 0,
  };
  for (const [key, want] of Object.entries(expect)) {
    fieldChecks++;
    const have = (got as unknown as Record<string, unknown>)[key];
    if (have !== want) fail(`${where} ${key}: got ${String(have)} want ${String(want)}`);
  }

  const pve = pveLookup(src.moveId ?? "");
  if (pve && pve.durationMs > 0) {
    pveChecked++;
    fieldChecks++;
    if (got.powerPve !== pve.power) {
      fail(`${where} powerPve: got ${got.powerPve} want ${pve.power}`);
    }
    fieldChecks++;
    if (got.durationMsPve !== pve.durationMs) {
      fail(`${where} durationMsPve: got ${got.durationMsPve} want ${pve.durationMs}`);
    }
    fieldChecks++;
    if (got.energyPve !== Math.max(-128, Math.min(pve.energyDelta, 127))) {
      fail(`${where} energyPve: got ${got.energyPve} want ${pve.energyDelta}`);
    }
    fieldChecks++;
    if (!got.hasPve) fail(`${where} hasPve flag unset despite PvE stats`);
  }
}

// ---- cp multipliers ---------------------------------------------------
if (hasRaw) {
  const maxLevel = Math.min(50, cpMultipliers.length);
  if (ds.maxLevel !== maxLevel) fail(`cpm levels ${ds.maxLevel} != ${maxLevel}`);
  // Tolerance is 1e-7 because the file quantises CPM at 1e-8 and a half level
  // compounds two quantised values. Anything looser would hide a real error.
  const CPM_TOLERANCE = 1e-7;
  for (let level = 1; level <= maxLevel; level++) {
    fieldChecks++;
    const want = cpMultipliers[level - 1] ?? 0;
    const got = ds.cpm(level);
    if (Math.abs(got - want) > CPM_TOLERANCE) fail(`cpm(${level}): got ${got} want ${want}`);
  }
  for (let level = 1.5; level <= maxLevel; level += 1) {
    fieldChecks++;
    const lo = cpMultipliers[Math.floor(level) - 1] ?? 0;
    const hi = cpMultipliers[Math.floor(level)] ?? lo;
    const want = cpmHalfLevel(lo, hi);
    const got = ds.cpm(level);
    if (Math.abs(got - want) > CPM_TOLERANCE) fail(`cpm(${level}): got ${got} want ${want}`);
  }
}

// ---- type chart -------------------------------------------------------
const typeIndex = (name: string): number => {
  const i = TYPES.indexOf(name as (typeof TYPES)[number]);
  if (i < 0) throw new Error(`unknown type ${name}`);
  return i;
};
const known: Array<[string, string, number]> = [
  ["fire", "grass", 1.6],
  ["fire", "water", 0.625],
  ["normal", "ghost", 0.390625],
  ["electric", "ground", 0.390625],
  ["ice", "dragon", 1.6],
  ["dark", "psychic", 1.6],
  ["fairy", "dragon", 1.6],
  ["steel", "fairy", 1.6],
];
for (const [atk, def, want] of known) {
  fieldChecks++;
  const got = ds.typeEffectiveness(typeIndex(atk), typeIndex(def));
  if (Math.abs(got - want) > 0.002) {
    fail(`type ${atk}->${def}: got ${got} want ${want}`);
  }
}
// Every row must match the game master exactly, not just the spot checks.
for (const [gmType, scalars] of chartRows) {
  const name = gmType.replace("POKEMON_TYPE_", "").toLowerCase();
  const atk = typeIndex(name);
  for (let def = 0; def < TYPES.length; def++) {
    fieldChecks++;
    const got = ds.typeEffectiveness(atk, def);
    const want = scalars[def] ?? 1;
    if (Math.abs(got - want) > 0.002) {
      fail(`type ${name}->${TYPES[def]}: got ${got} want ${want}`);
    }
  }
}

// ---- evolution edges --------------------------------------------------
// Recompute the expected graph from the raw devcontrib evolution branches and
// compare every edge and candy cost with the packed section, in both
// directions. This is deliberately separate from the builder's code.
let evoChecked = 0;
if (hasRaw) {
  const normEvo = (value: string): string =>
    value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const speciesIds = new Set(sorted.map((p) => p.speciesId ?? "").filter(Boolean));
  const pvpById = new Map<string, RawPokemon>();
  for (const p of sorted) if (p.speciesId) pvpById.set(p.speciesId, p);
  const pvpByDevKey = new Map<string, string>();
  for (const p of sorted) {
    const id = p.speciesId ?? "";
    if (!id || id.endsWith("_shadow")) continue;
    let key = normEvo(id);
    if (key.endsWith("_ALOLAN")) key = `${key.slice(0, -"_ALOLAN".length)}_ALOLA`;
    if (!pvpByDevKey.has(key)) pvpByDevKey.set(key, id);
  }
  const specialKeys: Record<string, string[]> = {
    AEGISLASH: ["aegislash_shield", "aegislash_blade"],
    TOXTRICITY_AMPED: ["toxtricity_amped", "toxtricity"],
  };
  const resolveKey = (key: string): string[] => {
    const special = specialKeys[key];
    if (special) {
      const found = special.filter((id) => speciesIds.has(id));
      if (found.length > 0) return found;
    }
    const direct = pvpByDevKey.get(key);
    if (direct) return [direct];
    const fallbacks: Array<[RegExp, string]> = [
      [/_(AUTUMN|SPRING|SUMMER|WINTER)$/, ""],
      [/_(RED|BLUE|ORANGE|WHITE|YELLOW)$/, ""],
      [/_FEMALE$/, ""],
      [/_(EAST|WEST)_SEA$/, ""],
    ];
    for (const [pattern, replacement] of fallbacks) {
      if (!pattern.test(key)) continue;
      const base = key.replace(pattern, replacement);
      const hit = pvpByDevKey.get(base);
      if (hit && speciesIds.has(hit)) return [hit];
    }
    return [];
  };
  const expected = new Map<string, number>();
  const addExpected = (from: string, to: string, candy: number): void => {
    if (from === to) return;
    const key = `${from}|${to}`;
    const prev = expected.get(key);
    if (prev !== undefined && prev !== candy) fail(`evolution raw conflict ${key}: ${prev} vs ${candy}`);
    expected.set(key, candy);
  };
  for (const entry of master) {
    const ps = entry.data?.pokemonSettings;
    if (!ps) continue;
    const form = ps.form ? normEvo(ps.form) : null;
    const pokemonId = ps.pokemonId ? normEvo(ps.pokemonId) : "";
    let sourceKey = form ?? pokemonId;
    if (form && pokemonId && form === `${pokemonId}_NORMAL`) sourceKey = pokemonId;
    if (sourceKey === "NIDORAN_NORMAL") sourceKey = pokemonId;
    const sources = resolveKey(sourceKey);
    if (sources.length === 0) continue;
    for (const branch of ps.evolutionBranch ?? []) {
      const evoId = branch.evolution ? normEvo(branch.evolution) : "";
      if (!evoId || typeof branch.candyCost !== "number" || branch.candyCost <= 0) continue;
      let targetKey = branch.form ? normEvo(branch.form) : evoId;
      if (targetKey === `${evoId}_NORMAL`) targetKey = evoId;
      for (const to of resolveKey(targetKey)) {
        for (const from of sources) addExpected(from, to, branch.candyCost);
      }
    }
  }
  const devcontribExpected = new Map(expected);
  for (const edge of SUPPLEMENTAL_EVOLUTIONS) {
    if (!speciesIds.has(edge.from) || !speciesIds.has(edge.to)) {
      fail(`supplemental evolution species missing: ${edge.from} -> ${edge.to}`);
      continue;
    }
    const pvpChild = pvpById.get(edge.to);
    const pvpParent = pvpById.get(edge.from);
    const pvpLinked =
      pvpChild?.family?.parent === edge.from ||
      (pvpParent?.family?.evolutions ?? []).includes(edge.to);
    if (!pvpLinked && !edge.pvpokeException) {
      fail(`supplemental evolution not in PvPoke family: ${edge.from} -> ${edge.to}`);
    }
    if (edge.anchor) {
      const anchor = devcontribExpected.get(`${edge.anchor.from}|${edge.anchor.to}`);
      if (anchor !== edge.candy) {
        fail(
          `supplemental evolution anchor ${edge.anchor.from} -> ${edge.anchor.to}: ` +
            `${anchor ?? "missing"} != ${edge.candy}`,
        );
      }
    }
    if (edge.basis === "stage" && edge.candy !== 100) {
      fail(`supplemental stage evolution cost must be 100: ${edge.from} -> ${edge.to}`);
    }
    addExpected(edge.from, edge.to, edge.candy);
  }
  for (const [key, candy] of [...expected]) {
    const [from, to] = key.split("|");
    if (!from || !to) continue;
    if (from.endsWith("_shadow") || to.endsWith("_shadow")) continue;
    const shadowKey = `${from}_shadow|${to}_shadow`;
    if (speciesIds.has(`${from}_shadow`) && speciesIds.has(`${to}_shadow`)) {
      if (!expected.has(shadowKey)) expected.set(shadowKey, candy);
    }
  }

  const seenEdges = new Set<string>();
  let actualCount = 0;
  for (let i = 0; i < ds.stats.speciesCount; i++) {
    const fromId = ds.speciesAt(i).id;
    const links = ds.evolutionLinks(i);
    for (let k = 1; k < links.to.length; k++) {
      if ((links.to[k - 1]?.speciesIndex ?? 0) >= (links.to[k]?.speciesIndex ?? 0)) {
        fail(`evolution ${fromId}: to links not strictly sorted`);
      }
    }
    for (let k = 1; k < links.from.length; k++) {
      if ((links.from[k - 1]?.speciesIndex ?? 0) >= (links.from[k]?.speciesIndex ?? 0)) {
        fail(`evolution ${fromId}: from links not strictly sorted`);
      }
    }
    for (const link of links.to) {
      actualCount++;
      const toId = ds.speciesAt(link.speciesIndex).id;
      const key = `${fromId}|${toId}`;
      fieldChecks++;
      if (seenEdges.has(key)) fail(`evolution duplicate edge ${key}`);
      seenEdges.add(key);
      const want = expected.get(key);
      if (want === undefined) fail(`evolution unexpected edge ${key} (${link.candy})`);
      else if (want !== link.candy) fail(`evolution ${key}: candy ${link.candy} != ${want}`);
      const back = ds.evolutionLinks(link.speciesIndex).from.find((l) => l.speciesIndex === i);
      fieldChecks++;
      if (!back) fail(`evolution ${key}: missing reverse link`);
      else if (back.candy !== link.candy) {
        fail(`evolution ${key}: reverse candy ${back.candy} != ${link.candy}`);
      }
    }
    for (const link of links.from) {
      const childId = ds.speciesAt(link.speciesIndex).id;
      fieldChecks++;
      if (!expected.has(`${childId}|${fromId}`)) {
        fail(`evolution unexpected parent link ${childId}|${fromId}`);
      }
    }
  }
  if (actualCount !== ds.stats.evolutionCount) {
    fail(`evolution count ${ds.stats.evolutionCount} != ${actualCount} links`);
  }
  if (seenEdges.size !== expected.size) {
    for (const key of expected.keys()) {
      if (!seenEdges.has(key)) fail(`evolution missing edge ${key}`);
    }
  }
  evoChecked = actualCount;
  if (evoChecked < 600) fail(`evolution edge count fell to ${evoChecked}`);
}

// ---- CP formula -------------------------------------------------------
let cpChecked = 0;
let cpInherited = 0;
let cpQuirks = 0;
if (hasRaw) {
// PvPoke publishes level25CP as the CP a species has at level 25 with 0/0/0
// IVs. That is an independent check of the whole chain the app depends on:
// base stats + CP multipliers + the CP formula.
const cp25ById = new Map<string, number>();
for (const p of gm.pokemon) {
  if (typeof p.level25CP === "number" && p.speciesId) cp25ById.set(p.speciesId, p.level25CP);
}

/**
 * Two upstream values are simply wrong, and both are provable:
 *  - blastoise_mega carries 1000, a round sentinel; its stats imply 2486.
 *  - electrode_hisuian carries base Electrode's 1263 while having 176/176/155
 *    stats, which imply 1296. The generic inheritance rule below misses this
 *    one only because the parent id has no separator to split on.
 */
const CP25_QUIRKS = new Map<string, string>([
  ["blastoise_mega", "upstream value is a sentinel"],
  ["electrode_hisuian", "upstream value is inherited from base Electrode"],
]);

for (let i = 0; i < ds.stats.speciesCount; i++) {
  const s = ds.speciesAt(i);
  if (s.level25cp === 0) continue;

  if (CP25_QUIRKS.has(s.id)) {
    cpQuirks++;
    continue;
  }

  // Forms that cannot be caught at level 25 just copy a parent species' value
  // (mega, primal, regional, armored). Checking those would test the copy, not
  // the formula, so they are counted separately.
  let prefix = s.id;
  let inherited = false;
  while (prefix.includes("_")) {
    prefix = prefix.slice(0, prefix.lastIndexOf("_"));
    if (cp25ById.get(prefix) === s.level25cp) {
      inherited = true;
      break;
    }
  }
  if (inherited) {
    cpInherited++;
    continue;
  }

  fieldChecks++;
  cpChecked++;
  const got = computeCp(s, 0, 0, 0, ds.cpm(25));
  if (got !== s.level25cp) {
    fail(`cp25 ${s.id}: formula gives ${got}, source says ${s.level25cp}`);
  }
}
// A floor, so a future data change cannot silently hollow out this check.
const cpCovered = cpChecked + cpInherited + cpQuirks;
if (cpCovered < 500) fail(`cp25 coverage fell to ${cpCovered} of ${ds.stats.speciesCount}`);
}

// Dataset-only probes locate species in the committed blob directly, so these
// checks run with or without the gitignored raw dumps.
const findSpeciesIndex = (id: string): number => {
  for (let i = 0; i < ds.stats.speciesCount; i++) {
    if (ds.speciesAt(i).id === id) return i;
  }
  return -1;
};

// ---- IV solver --------------------------------------------------------
// Generate a rollout, then require the solver to find it again.
let ivChecked = 0;
for (const [id, level] of [
  ["bulbasaur", 25],
  ["mewtwo", 40],
  ["magikarp", 15],
  ["lapras", 35.5],
] as const) {
  const idx = findSpeciesIndex(id);
  if (idx < 0) {
    fail(`iv: probe species ${id} missing`);
    continue;
  }
  const species = ds.speciesAt(idx);
  const cpm = ds.cpm(level);
  for (const [a, d, st] of [
    [15, 15, 15],
    [0, 0, 0],
    [10, 7, 3],
  ] as const) {
    const cp = computeCp(species, a, d, st, cpm);
    const hp = computeHp(species, st, cpm);
    const found = solveIv(ds, species, level, cp, hp);
    ivChecked++;
    if (!found.some((r) => r.atk === a && r.def === d && r.sta === st)) {
      fail(`iv: ${id} L${level} ${a}/${d}/${st} -> CP ${cp} HP ${hp} not found in ${found.length} rows`);
    }
  }
}

// ---- league spreads ---------------------------------------------------
// Invariants that must hold for any sane ranking, without a reference answer:
// under the cap, sorted by stat product, and the winner uses the space it has.
let pvpChecked = 0;
for (const id of ["azumarill", "medicham", "sableye", "registeel", "venusaur"]) {
  const idx = findSpeciesIndex(id);
  if (idx < 0) {
    fail(`pvp: probe species ${id} missing`);
    continue;
  }
  const species = ds.speciesAt(idx);
  for (const cap of [1500, 2500]) {
    const rows = bestSpreads(ds, species, cap, 5);
    if (rows.length === 0) {
      fail(`pvp: ${id} cap ${cap} produced no spreads`);
      continue;
    }
    pvpChecked++;
    for (const r of rows) {
      fieldChecks++;
      if (r.cp > cap) fail(`pvp: ${id} cap ${cap} returned CP ${r.cp}`);
      if (r.level < 1 || r.level > ds.maxLevel) fail(`pvp: ${id} level ${r.level} out of range`);
      if (r.atk > 15 || r.def > 15 || r.sta > 15) fail(`pvp: ${id} IV out of range`);
    }
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1]?.product ?? 0;
      const cur = rows[i]?.product ?? 0;
      if (cur > prev + 1e-9) fail(`pvp: ${id} cap ${cap} rows not sorted by stat product`);
    }
    // Rank 1 is NOT 15/15/15: attack IV inflates CP faster than it inflates
    // stat product, so the winner trades attack for a higher level. That is
    // the well-known "low attack for capped leagues" effect, and the ranking
    // reproducing it is evidence it works rather than evidence it is broken.
    //
    // So the checks that hold are: the winner cannot go one half level higher,
    // and no sampled spread beats it when measured with a linear level scan
    // (an independent path to the same answer as the binary search).
    const top = rows[0];
    if (top) {
      if (top.level < ds.maxLevel) {
        fieldChecks++;
        const next = computeCp(species, top.atk, top.def, top.sta, ds.cpm(top.level + 0.5));
        if (next <= cap) {
          fail(`pvp: ${id} cap ${cap} stopped at level ${top.level} but ${next} still fits`);
        }
      }

      for (let k = 0; k < 48; k++) {
        const a = (k * 7) % 16;
        const d = (k * 11) % 16;
        const s = (k * 13) % 16;
        let bestLevel = -1;
        for (let lvl = 1; lvl <= ds.maxLevel; lvl += 0.5) {
          if (computeCp(species, a, d, s, ds.cpm(lvl)) <= cap) bestLevel = lvl;
          else break;
        }
        if (bestLevel < 0) continue;
        const cpm = ds.cpm(bestLevel);
        const product =
          (species.atk + a) * cpm * ((species.def + d) * cpm) * ((species.hp + s) * cpm);
        fieldChecks++;
        if (product > top.product + 1e-6) {
          fail(`pvp: ${id} cap ${cap} spread ${a}/${d}/${s} at ${bestLevel} beats rank 1`);
        }
      }
    }
  }
}

// ---- IV rank ----------------------------------------------------------
// The rank is "how many spreads beat me, plus one", so it can be checked
// against the independently sorted top-five list: the i-th best spread must
// report rank i+1. Two code paths, one answer.
let rankChecked = 0;
for (const id of ["azumarill", "medicham", "venusaur", "registeel"]) {
  const idx = findSpeciesIndex(id);
  if (idx < 0) continue;
  const species = ds.speciesAt(idx);
  for (const cap of [1500, 2500]) {
    const five = bestSpreads(ds, species, cap, 5);
    for (let i = 0; i < five.length; i++) {
      const sp = five[i];
      if (!sp) continue;
      const r = rankSpread(ds, species, cap, sp.atk, sp.def, sp.sta);
      rankChecked++;
      fieldChecks += 3;
      if (!r) {
        fail(`rank: ${id} cap ${cap} spread #${i + 1} could not be ranked`);
        continue;
      }
      // The list the user sees and the rank checker must agree exactly, ties
      // included — that is the whole point of having both code paths.
      if (r.rank !== sp.rank) {
        fail(`rank: ${id} cap ${cap} spread #${i + 1} ranks ${r.rank}, list says ${sp.rank}`);
      }
      if (Math.abs(r.ratio - 1) > 1e-9 && i === 0) {
        fail(`rank: ${id} cap ${cap} leader ratio ${r.ratio.toFixed(6)}`);
      }
      if (r.total < 1 || r.total > 4096) fail(`rank: ${id} total ${r.total}`);
      if (r.cp > cap) fail(`rank: ${id} cap ${cap} returned CP ${r.cp}`);
    }
  }
}

// ---- movesets ----------------------------------------------------------
// Sorted, positive, and every pair must be one the species can actually learn.
let movesetsChecked = 0;
const moveById = new Map<string, Move>();
for (let i = 0; i < ds.stats.moveCount; i++) {
  const m = ds.moveAt(i);
  moveById.set(m.id, m);
}
for (const id of ["venusaur", "mewtwo", "kyogre"]) {
  const idx = findSpeciesIndex(id);
  if (idx < 0) continue;
  const species = ds.speciesAt(idx);
  const rows = bestMovesets(ds, species, moveById, 3);
  if (rows.length === 0) {
    fail(`movesets: ${id} produced none`);
    continue;
  }
  movesetsChecked++;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    fieldChecks += 3;
    if (rows[i - 1] && (rows[i - 1]?.dps ?? 0) < row.dps) fail(`movesets: ${id} not sorted`);
    if (!(row.dps > 0)) fail(`movesets: ${id} dps ${row.dps}`);
    if (!species.fastMoves.includes(row.fast.id)) fail(`movesets: ${id} cannot learn ${row.fast.id}`);
    if (!species.chargedMoves.includes(row.charged.id)) {
      fail(`movesets: ${id} cannot learn ${row.charged.id}`);
    }
  }
}

// ---- counter scale -----------------------------------------------------
// A canary for the damage formula: an order-of-magnitude error in the
// 0.5 x atk / def term is invisible to ordering checks but obvious here. Real
// top counters against Kyogre sit near 25 DPS; the band catches 10x and 2x bugs.
const kyogreIdx = findSpeciesIndex("kyogre");
if (kyogreIdx >= 0) {
  const top = rankCounters(ds, ds.speciesAt(kyogreIdx), moveById, 1)[0];
  if (!top) {
    fail("counters: nothing ranked against Kyogre");
  } else {
    fieldChecks += 2;
    if (top.dps < 10 || top.dps > 40) {
      fail(`counters: top DPS ${top.dps.toFixed(1)} outside the 10..40 band`);
    }
    if (!(top.power > 0)) fail("counters: power is not positive");
  }
}

console.log(
  `${hasRaw ? "round-trip" : "dataset-only"}: ${ds.stats.speciesCount} species, ` +
    `${ds.stats.moveCount} moves, ` +
    `${hasRaw ? `${evoChecked} evolution edges checked` : `${ds.stats.evolutionCount} evolution edges (round-trip skipped)`}, ` +
    `${pveChecked} PvE merges, ${cpChecked} cp25 checks ` +
    `(${cpInherited} inherited, ${cpQuirks} bad upstream skipped), ${ivChecked} iv ` +
    `round-trips, ${pvpChecked} league spreads, ${rankChecked} iv ranks, ` +
    `${movesetsChecked} movesets, ${ds.maxLevel} cpm levels, ${fieldChecks} field checks`,
);
if (failures.length > 0) {
  console.error(`\n${failures.length} mismatch(es):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  hasRaw
    ? "round-trip: OK — reader output matches all four upstream dumps"
    : "verify: OK — dataset-only checks (data/raw absent; upstream round-trip skipped)",
);
