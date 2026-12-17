/**
 * Builds datasets/pgx-<sha>.bin from four licensed community dumps:
 *
 *   data/raw/pvpoke-gamemaster.json        species, base stats, movesets, PvP moves (MIT)
 *   data/raw/doctor-moves-enriched.json    PvE power/duration/energy (CC BY 4.0)
 *   data/raw/doctor-dataset.json           Japanese -> English move names (CC BY 4.0)
 *   data/raw/devcontrib-master.json        CP multipliers, type chart, old PvE fallback,
 *                                         evolution branches and candy costs (MIT)
 *
 * PvPoke's MIT family links (plus one manual Hisuian Goodra correction) fill a
 * small set of real GO evolutions missing from the 2022 devcontrib snapshot;
 * their costs are derived from that snapshot.
 *
 *   bun pipeline/build-dataset.ts            build, write, report
 *   bun pipeline/build-dataset.ts --check    verify it matches the committed blob
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import {
  CPM_SCALE,
  FORMAT_VERSION,
  HEADER_BYTES,
  MAGIC,
  NO_TYPE,
  MoveFlag,
  SECTION_ENTRY_BYTES,
  SectionId,
  SpeciesFlag,
  TYPE_COUNT,
  TYPE_SCALE,
  TYPES,
  deriveMoveId,
  deriveSpeciesId,
} from "../src/dataset/format";
import { ByteWriter } from "../src/dataset/writer";
import { SUPPLEMENTAL_EVOLUTIONS } from "./evolution-supplement";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RAW_PVPOKE = join(ROOT, "data", "raw", "pvpoke-gamemaster.json");
const RAW_DOCTOR_MOVES = join(ROOT, "data", "raw", "doctor-moves-enriched.json");
const RAW_DOCTOR_DATASET = join(ROOT, "data", "raw", "doctor-dataset.json");
const RAW_DEVCONTRIB = join(ROOT, "data", "raw", "devcontrib-master.json");
const OUT_DIR = join(ROOT, "datasets");
const CHECK = process.argv.includes("--check");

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
      pokemonType?: string;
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

for (const path of [RAW_PVPOKE, RAW_DOCTOR_MOVES, RAW_DOCTOR_DATASET, RAW_DEVCONTRIB]) {
  if (!existsSync(path)) {
    console.error(`missing ${path} — run \`bun run fetch:data\``);
    process.exit(1);
  }
}

const rawText = readFileSync(RAW_PVPOKE, "utf8");
const rawSha = createHash("sha256").update(rawText).digest("hex");
const gm = JSON.parse(rawText) as {
  pokemon?: RawPokemon[];
  moves?: RawMove[];
  shadowPokemon?: Array<string | { speciesId?: string; id?: string }>;
};
const doctorMovesText = readFileSync(RAW_DOCTOR_MOVES, "utf8");
const doctorMoves = JSON.parse(doctorMovesText) as { fast?: DoctorMove[]; charge?: DoctorMove[] };
const doctorDatasetText = readFileSync(RAW_DOCTOR_DATASET, "utf8");
const doctorDataset = JSON.parse(doctorDatasetText) as { records?: DoctorRecord[] };
const devText = readFileSync(RAW_DEVCONTRIB, "utf8");
const devMaster = JSON.parse(devText) as { template?: GameMasterEntry[] };

const pokemon = gm.pokemon ?? [];
const pvpById = new Map<string, RawPokemon>();
for (const p of pokemon) if (p.speciesId) pvpById.set(p.speciesId, p);
const movesRaw = gm.moves ?? [];
if (pokemon.length === 0) throw new Error("gamemaster has no pokemon");
if (movesRaw.length === 0) throw new Error("gamemaster has no moves");

// ---- game master extracts ---------------------------------------------
interface PveMove {
  power: number;
  durationMs: number;
  energyDelta: number;
}
const pveMoves = new Map<string, PveMove>();
/**
 * Sources disagree about move ids (FUTURE_SIGHT vs FUTURESIGHT, EMBER_FAST vs
 * EMBER), so keys are normalised to uppercase alphanumerics.
 */
const normMoveKey = (id: string): string => id.toUpperCase().replace(/[^A-Z0-9]/g, "");
let cpMultipliers: number[] | undefined;
const typeRows = new Map<number, { scalars: number[]; typeId?: string }>();

const TYPE_BY_GM_NAME = new Map<string, number>(
  TYPES.map((t, i) => [`POKEMON_TYPE_${t.toUpperCase()}`, i]),
);

// Doctor Pokegogo publishes Japanese move names with the PvE numbers. Pair them
// with English names from its own recommendation fields (CC BY 4.0).
const jaToEn = new Map<string, string>();
const REC_PAIRS: Array<[keyof DoctorRecommendation, keyof DoctorRecommendation]> = [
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
    for (const [enKey, jaKey] of REC_PAIRS) {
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
    bars > 0
      ? -Math.round(100 / bars)
      : Math.round((move.eps ?? 0) * (durationMs / 1000));
  pveMoves.set(normMoveKey(en), {
    power: move.power ?? 0,
    durationMs,
    energyDelta,
  });
}

// The MIT game-master repo supplies the CPM table, type chart and an older
// fallback for moves that Doctor Pokegogo's newer file does not map.
for (const entry of devMaster.template ?? []) {
  const d = entry.data;
  if (!d) continue;
  const ms = d.moveSettings;
  if (ms) {
    // 22 moves carry a numeric movementId; their name is only in the template.
    const fromTemplate = entry.templateId?.match(/^V\d+_MOVE_(.+)$/)?.[1];
    const name = typeof ms.movementId === "string" ? ms.movementId : fromTemplate;
    if (name) {
      const rec: PveMove = {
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
    const atk = TYPE_BY_GM_NAME.get(d.typeEffective.attackType);
    if (atk !== undefined) {
      typeRows.set(atk, { scalars: d.typeEffective.attackScalar });
    }
  }
}

if (!cpMultipliers || cpMultipliers.length < 50) {
  throw new Error("game master has no usable cpMultiplier table");
}
if (typeRows.size !== TYPE_COUNT) {
  throw new Error(`type chart incomplete: ${typeRows.size}/${TYPE_COUNT} rows`);
}

const typeId = new Map<string, number>(TYPES.map((t, i) => [t, i]));
const tid = (name: string | undefined, where: string | undefined): number => {
  if (name === undefined || name === "none") return NO_TYPE;
  const v = typeId.get(name);
  if (v === undefined) throw new Error(`unknown type ${JSON.stringify(name)} on ${where}`);
  return v;
};

// ---- deterministic ordering -------------------------------------------
const moves = [...movesRaw].sort((a, b) => (a.moveId ?? "").localeCompare(b.moveId ?? ""));
const species = [...pokemon].sort((a, b) => {
  const d = (a.dex ?? 0) - (b.dex ?? 0);
  return d !== 0 ? d : (a.speciesId ?? "").localeCompare(b.speciesId ?? "");
});

// ---- fast / charged classification ------------------------------------
// PvPoke move ids do not say which kind they are, but species usage does.
const fastIds = new Set<string>();
const chargedIds = new Set<string>();
for (const s of species) {
  for (const id of s.fastMoves ?? []) fastIds.add(id);
  for (const id of s.chargedMoves ?? []) chargedIds.add(id);
}

// ---- dictionary -------------------------------------------------------
const dictStrings = new Set<string>();
for (const s of species) {
  if (s.speciesName) dictStrings.add(s.speciesName);
  const id = s.speciesId ?? "";
  if (id && deriveSpeciesId(s.speciesName ?? "") !== id) dictStrings.add(id);
}
for (const m of moves) {
  if (m.name) dictStrings.add(m.name);
  const id = m.moveId ?? "";
  if (id && deriveMoveId(m.name ?? "") !== id) dictStrings.add(id);
}
const dict = [...dictStrings].sort();
if (dict.length > 0xffff) throw new Error(`dictionary too large: ${dict.length}`);
const dictIndex = new Map<string, number>(dict.map((s, i) => [s, i]));
const idx = (s: string | undefined): number => {
  const v = s === undefined ? undefined : dictIndex.get(s);
  if (v === undefined) throw new Error(`dictionary miss: ${JSON.stringify(s)}`);
  return v;
};

// ---- move lookup + PvE merge ------------------------------------------
const moveIndex = new Map<string, number>();
moves.forEach((m, i) => {
  if (m.moveId !== undefined) moveIndex.set(m.moveId, i);
});

const pveFor = (id: string): PveMove | undefined => {
  const direct = pveMoves.get(normMoveKey(`${id}_FAST`)) ?? pveMoves.get(normMoveKey(id));
  if (direct) return direct;
  // PvPoke marks its PvP-tuned variants with a `_PLUS` suffix; they are the
  // same move on the PvE side.
  if (id.endsWith("_PLUS")) {
    const base = id.slice(0, -"_PLUS".length);
    return pveMoves.get(normMoveKey(`${base}_FAST`)) ?? pveMoves.get(normMoveKey(base));
  }
  return undefined;
};

const unresolvedPve: string[] = [];
const movePve = moves.map((m) => {
  const id = m.moveId ?? "";
  const hit = pveFor(id);
  if (!hit) unresolvedPve.push(id);
  return hit ?? { power: 0, durationMs: 0, energyDelta: 0 };
});

const unknownMoveRefs = new Set<string>();
const fastIdx: number[][] = [];
const chargedIdx: number[][] = [];
for (const s of species) {
  const toIdx = (ids: string[] | undefined): number[] => {
    const out: number[] = [];
    for (const id of ids ?? []) {
      const mi = moveIndex.get(id);
      if (mi === undefined) {
        unknownMoveRefs.add(id);
        continue;
      }
      out.push(mi);
    }
    return out;
  };
  fastIdx.push(toIdx(s.fastMoves));
  chargedIdx.push(toIdx(s.chargedMoves));
}

// ---- shadow set -------------------------------------------------------
const shadowIds = new Set<string>();
for (const entry of gm.shadowPokemon ?? []) {
  const id = typeof entry === "string" ? entry : (entry.speciesId ?? entry.id);
  if (id) shadowIds.add(id);
}
const isShadow = (id: string): boolean => id.endsWith("_shadow") || shadowIds.has(id);

const seen = new Set<string>();
for (const s of species) {
  const id = s.speciesId ?? "";
  if (seen.has(id)) throw new Error(`duplicate speciesId ${id}`);
  seen.add(id);
}

// ---- evolution edges --------------------------------------------------
// The MIT devcontrib game master stores standard evolution branches with
// candyCost on each pokemonSettings entry. PvPoke supplies the species ids and
// shadow forms. We ignore `parentPokemonId` (some entries are stale) and only
// use evolutionBranch entries that carry a positive candy cost. Temporary
// (Mega/Primal) evolutions use Mega Energy, not candy, so they are excluded.
interface EvolutionRow {
  from: number;
  to: number;
  candy: number;
}
const evolutionEdgeMap = new Map<string, { from: string; to: string; candy: number }>();
const evolutionUnresolvedTargets: string[] = [];
let baseEvolutionCount = 0;
{
  const normEvo = (value: string): string =>
    value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const devKeyForPvp = (id: string): string => {
    let key = normEvo(id);
    if (key.endsWith("_ALOLAN")) key = `${key.slice(0, -"_ALOLAN".length)}_ALOLA`;
    return key;
  };
  const speciesIds = new Set(species.map((s) => s.speciesId ?? ""));
  const pvpByDevKey = new Map<string, string>();
  for (const s of species) {
    const id = s.speciesId ?? "";
    if (!id || id.endsWith("_shadow")) continue;
    const key = devKeyForPvp(id);
    if (!pvpByDevKey.has(key)) pvpByDevKey.set(key, id);
  }
  // PvPoke distinguishes some forms that devcontrib lists under one base id
  // (seasonal Deerling/Sawsbuck, Flabebe colours, Pyroar gender, sea Gastrodon,
  // Aegislash stances). Map those dev form keys back to the PvPoke entries.
  const fallbackTargets = (key: string): string[] => {
    const out: string[] = [];
    const patterns: Array<[RegExp, string]> = [
      [/_(AUTUMN|SPRING|SUMMER|WINTER)$/, ""],
      [/_(RED|BLUE|ORANGE|WHITE|YELLOW)$/, ""],
      [/_FEMALE$/, ""],
      [/_(EAST|WEST)_SEA$/, ""],
    ];
    for (const [pattern, replacement] of patterns) {
      if (!pattern.test(key)) continue;
      const base = key.replace(pattern, replacement);
      const hit = pvpByDevKey.get(base);
      if (hit && speciesIds.has(hit) && !out.includes(hit)) out.push(hit);
    }
    return out;
  };
  const specialTargets = new Map<string, string[]>([
    ["AEGISLASH", ["aegislash_shield", "aegislash_blade"]],
    // PvPoke's plain `toxtricity` entry has the Amped form's stats and no
    // separate dev form; link it with Amped from the same Toxel branch.
    ["TOXTRICITY_AMPED", ["toxtricity_amped", "toxtricity"]],
  ]);
  const resolveDevKey = (key: string): string[] => {
    const special = specialTargets.get(key);
    if (special) {
      const found = special.filter((id) => speciesIds.has(id));
      if (found.length > 0) return found;
    }
    const direct = pvpByDevKey.get(key);
    if (direct) return speciesIds.has(direct) ? [direct] : [];
    return fallbackTargets(key);
  };

  for (const entry of devMaster.template ?? []) {
    const ps = entry.data?.pokemonSettings;
    if (!ps) continue;
    const form = ps.form ? normEvo(ps.form) : null;
    const pokemonId = ps.pokemonId ? normEvo(ps.pokemonId) : "";
    let sourceKey = form ?? pokemonId;
    if (form && pokemonId && form === `${pokemonId}_NORMAL`) sourceKey = pokemonId;
    // Nidoran uses the generic NIDORAN_NORMAL form name, so keep the species.
    if (sourceKey === "NIDORAN_NORMAL") sourceKey = pokemonId;
    const sources = resolveDevKey(sourceKey);
    if (sources.length === 0) continue; // costumes and forms absent from PvPoke
    for (const branch of ps.evolutionBranch ?? []) {
      const evoId = branch.evolution ? normEvo(branch.evolution) : "";
      if (!evoId || typeof branch.candyCost !== "number" || branch.candyCost <= 0) continue;
      let targetKey = branch.form ? normEvo(branch.form) : evoId;
      if (targetKey === `${evoId}_NORMAL`) targetKey = evoId;
      const targets = resolveDevKey(targetKey);
      if (targets.length === 0) {
        evolutionUnresolvedTargets.push(`${sourceKey}->${targetKey}`);
        continue;
      }
      for (const from of sources) {
        for (const to of targets) {
          if (from === to) continue;
          const key = `${from}|${to}`;
          const existing = evolutionEdgeMap.get(key);
          if (existing && existing.candy !== branch.candyCost) {
            throw new Error(
              `evolution cost conflict for ${key}: ${existing.candy} vs ${branch.candyCost}`,
            );
          }
          if (!existing) evolutionEdgeMap.set(key, { from, to, candy: branch.candyCost });
        }
      }
    }
  }
  if (evolutionUnresolvedTargets.length > 0) {
    throw new Error(`evolution targets not in dataset: ${evolutionUnresolvedTargets.join(", ")}`);
  }
  // PvPoke family links fill real GO evolutions that the 2022 snapshot
  // predates. The list is explicit so non-GO family links (Kleavor), costume
  // forms and special-cost families cannot leak into the graph.
  for (const edge of SUPPLEMENTAL_EVOLUTIONS) {
    if (!speciesIds.has(edge.from) || !speciesIds.has(edge.to)) {
      throw new Error(`supplemental evolution species missing: ${edge.from} -> ${edge.to}`);
    }
    const pvpChild = pvpById.get(edge.to);
    const pvpParent = pvpById.get(edge.from);
    const pvpLinked =
      pvpChild?.family?.parent === edge.from ||
      (pvpParent?.family?.evolutions ?? []).includes(edge.to);
    if (!pvpLinked && !edge.pvpokeException) {
      throw new Error(`supplemental evolution not in PvPoke family: ${edge.from} -> ${edge.to}`);
    }
    if (edge.anchor) {
      const anchor = evolutionEdgeMap.get(`${edge.anchor.from}|${edge.anchor.to}`);
      if (!anchor || anchor.candy !== edge.candy) {
        throw new Error(
          `supplemental evolution anchor missing or wrong: ${edge.from} -> ${edge.to} (${edge.candy})`,
        );
      }
    }
    if (edge.basis === "stage" && edge.candy !== 100) {
      throw new Error(`supplemental stage evolution cost must be 100: ${edge.from} -> ${edge.to}`);
    }
    const key = `${edge.from}|${edge.to}`;
    const existing = evolutionEdgeMap.get(key);
    if (existing && existing.candy !== edge.candy) {
      throw new Error(
        `supplemental evolution cost conflict for ${key}: ${existing.candy} vs ${edge.candy}`,
      );
    }
    if (!existing) {
      evolutionEdgeMap.set(key, { from: edge.from, to: edge.to, candy: edge.candy });
    }
  }
  baseEvolutionCount = evolutionEdgeMap.size;
  // Shadow Pokémon evolve through the same candy chain. The game master stores
  // shadow as a flag on the species, not as separate evolution branches, so
  // mirror every base edge when PvPoke has both shadow species.
  for (const edge of [...evolutionEdgeMap.values()]) {
    if (edge.from.endsWith("_shadow") || edge.to.endsWith("_shadow")) continue;
    const from = `${edge.from}_shadow`;
    const to = `${edge.to}_shadow`;
    if (!speciesIds.has(from) || !speciesIds.has(to)) continue;
    const key = `${from}|${to}`;
    if (!evolutionEdgeMap.has(key)) {
      evolutionEdgeMap.set(key, { from, to, candy: edge.candy });
    }
  }
}
const speciesIndexById = new Map<string, number>();
species.forEach((s, i) => {
  if (s.speciesId !== undefined) speciesIndexById.set(s.speciesId, i);
});
const evolutionRows: EvolutionRow[] = [...evolutionEdgeMap.values()]
  .map((edge) => {
    const from = speciesIndexById.get(edge.from);
    const to = speciesIndexById.get(edge.to);
    if (from === undefined || to === undefined) {
      throw new Error(`evolution edge references unknown species: ${edge.from} -> ${edge.to}`);
    }
    if (edge.candy > 0xffff) throw new Error(`evolution candy cost overflow: ${edge.candy}`);
    return { from, to, candy: edge.candy };
  })
  .sort((a, b) => a.from - b.from || a.to - b.to);
const shadowEvolutionCount = evolutionRows.length - baseEvolutionCount;
const evolutionLinkedSpecies = new Set<number>();
for (const edge of evolutionRows) {
  evolutionLinkedSpecies.add(edge.from);
  evolutionLinkedSpecies.add(edge.to);
}

// ---- sections ---------------------------------------------------------
const enc = new TextEncoder();
const pad4 = (b: Uint8Array): Uint8Array => {
  const rem = b.length % 4;
  if (rem === 0) return b;
  const out = new Uint8Array(b.length + (4 - rem));
  out.set(b);
  return out;
};

const stringsW = new ByteWriter(64 * 1024);
stringsW.u32(dict.length);
const encoded = dict.map((s) => enc.encode(s));
for (const e of encoded) stringsW.varint(e.length);
const beforeBlob = stringsW.length;
for (const e of encoded) stringsW.bytes(e);
const stringIndexBytes = beforeBlob - 4;
const stringBlobBytes = stringsW.length - beforeBlob;

const typesW = new ByteWriter(512);
typesW.u8(TYPES.length);
for (const t of TYPES) {
  const b = enc.encode(t);
  typesW.u8(b.length).bytes(b);
}

// CP multipliers: levels 1..50 (the game caps there).
const CPM_LEVELS = Math.min(50, cpMultipliers.length);
const cpmW = new ByteWriter(256);
cpmW.u8(CPM_LEVELS);
cpmW.padTo(4);
for (let i = 0; i < CPM_LEVELS; i++) {
  const v = cpMultipliers[i] ?? 0;
  cpmW.u32(Math.round(v * CPM_SCALE));
}

// Type chart, transposed into our canonical type order.
const chartW = new ByteWriter(TYPE_COUNT * TYPE_COUNT * 2);
for (let atk = 0; atk < TYPE_COUNT; atk++) {
  const row = typeRows.get(atk);
  if (!row) throw new Error(`type chart missing row ${atk}`);
  for (let def = 0; def < TYPE_COUNT; def++) {
    const scalar = row.scalars[def];
    if (scalar === undefined) throw new Error(`type chart row ${atk} short`);
    chartW.u16(Math.round(scalar * TYPE_SCALE));
  }
}

// Spot-check the transpose against four values every player knows. If the
// game master order ever differs from TYPES, this fails instead of silently
// producing a plausible-but-wrong chart.
const expectScalar = (atk: string, def: string, want: number): void => {
  const a = TYPE_BY_GM_NAME.get(`POKEMON_TYPE_${atk}`);
  const d = TYPE_BY_GM_NAME.get(`POKEMON_TYPE_${def}`);
  if (a === undefined || d === undefined) throw new Error(`type check: ${atk}/${def} unknown`);
  const got = typeRows.get(a)?.scalars[d];
  if (got === undefined || Math.abs(got - want) > 0.001) {
    throw new Error(`type chart wrong: ${atk} vs ${def} = ${got}, expected ${want}`);
  }
};
expectScalar("FIRE", "GRASS", 1.6);
expectScalar("FIRE", "WATER", 0.625);
expectScalar("NORMAL", "GHOST", 0.390625);
expectScalar("ELECTRIC", "GROUND", 0.390625);
expectScalar("ICE", "DRAGON", 1.6);

const n = species.length;
const moveIndicesW = new ByteWriter(16 * 1024);
let miCursor = 0;
for (let i = 0; i < n; i++) {
  for (const m of fastIdx[i] ?? []) moveIndicesW.u16(m);
  miCursor += (fastIdx[i] ?? []).length;
}
const chargedBase = miCursor;
for (let i = 0; i < n; i++) {
  for (const m of chargedIdx[i] ?? []) moveIndicesW.u16(m);
  miCursor += (chargedIdx[i] ?? []).length;
}
const miSection = new ByteWriter(16 * 1024);
miSection.u32(miCursor).bytes(moveIndicesW.finish());

const cost100 = (value: unknown, where: string | undefined): number => {
  const stardust = typeof value === "number" ? value : 0;
  if (stardust % 100 !== 0) {
    throw new Error(`thirdMoveCost ${stardust} not a multiple of 100 (${where})`);
  }
  if (stardust / 100 > 0xffff) throw new Error(`thirdMoveCost ${stardust} overflows u16/100`);
  return stardust / 100;
};

const spW = new ByteWriter(256 * 1024);
spW.u32(n);
spW.padTo(4);
for (const s of species) spW.u16(Math.min(s.dex ?? 0, 0xffff));
spW.padTo(4);
for (const s of species) {
  const primary = tid((s.types ?? [])[0], s.speciesId);
  if (primary === NO_TYPE) throw new Error(`species ${s.speciesId} has no primary type`);
  spW.u8(primary);
}
spW.padTo(4);
for (const s of species) {
  const t = s.types ?? [];
  spW.u8(t.length > 1 ? tid(t[1], s.speciesId) : NO_TYPE);
}
spW.padTo(4);
for (const s of species) spW.u16(s.baseStats?.atk ?? 0);
spW.padTo(4);
for (const s of species) spW.u16(s.baseStats?.def ?? 0);
spW.padTo(4);
for (const s of species) spW.u16(s.baseStats?.hp ?? 0);
spW.padTo(4);
for (const s of species) spW.u16(s.level25CP ?? 0);
spW.padTo(4);
for (const s of species) spW.u16(cost100(s.thirdMoveCost, s.speciesId));
spW.padTo(4);
for (const s of species) spW.u8(Math.min(s.buddyDistance ?? 0, 0xff));
spW.padTo(4);
const spIdDerived = species.map((s) => deriveSpeciesId(s.speciesName ?? "") === s.speciesId);
for (let i = 0; i < n; i++) {
  const s = species[i];
  if (!s) throw new Error("index gap");
  const flags =
    (s.released === false ? 0 : SpeciesFlag.Released) |
    (isShadow(s.speciesId ?? "") ? SpeciesFlag.Shadow : 0) |
    (spIdDerived[i] ? SpeciesFlag.IdDerived : 0);
  spW.u8(flags);
}
spW.padTo(4);
for (const s of species) spW.u16(idx(s.speciesName));
spW.padTo(4);
for (let i = 0; i < n; i++) {
  const s = species[i];
  if (!s) throw new Error("index gap");
  spW.u16(spIdDerived[i] ? 0 : idx(s.speciesId));
}
spW.padTo(4);
let fastCursor = 0;
for (let i = 0; i < n; i++) {
  spW.u16(fastCursor);
  fastCursor += (fastIdx[i] ?? []).length;
}
spW.padTo(4);
for (let i = 0; i < n; i++) spW.u8((fastIdx[i] ?? []).length);
spW.padTo(4);
let chargedCursor = chargedBase;
for (let i = 0; i < n; i++) {
  spW.u16(chargedCursor);
  chargedCursor += (chargedIdx[i] ?? []).length;
}
spW.padTo(4);
for (let i = 0; i < n; i++) spW.u8((chargedIdx[i] ?? []).length);
spW.padTo(4);

const movesW = new ByteWriter(16 * 1024);
movesW.u32(moves.length);
movesW.padTo(4);
for (const m of moves) movesW.u8(tid(m.type, m.moveId));
movesW.padTo(4);
for (const m of moves) movesW.u8(Math.max(0, Math.min(m.power ?? 0, 0xff)));
movesW.padTo(4);
for (const m of moves) movesW.i8(Math.max(-128, Math.min(m.energy ?? 0, 127)));
movesW.padTo(4);
for (const m of moves) movesW.u8(Math.max(0, Math.min(m.energyGain ?? 0, 0xff)));
movesW.padTo(4);
for (const m of moves) movesW.u16(Math.min(m.cooldown ?? 0, 0xffff));
movesW.padTo(4);
for (const m of moves) movesW.u8(Math.min(m.turns ?? 0, 0xff));
movesW.padTo(4);
for (const m of moves) movesW.u16(idx(m.name));
movesW.padTo(4);
const mvIdDerived = moves.map((m) => deriveMoveId(m.name ?? "") === m.moveId);
moves.forEach((m, i) => movesW.u16(mvIdDerived[i] ? 0 : idx(m.moveId)));
movesW.padTo(4);
moves.forEach((_, i) => movesW.u16(Math.min(movePve[i]?.power ?? 0, 0xffff)));
movesW.padTo(4);
moves.forEach((_, i) => movesW.u16(Math.min(movePve[i]?.durationMs ?? 0, 0xffff)));
movesW.padTo(4);
moves.forEach((_, i) => {
  const e = movePve[i]?.energyDelta ?? 0;
  movesW.i8(Math.max(-128, Math.min(e, 127)));
});
movesW.padTo(4);
for (let i = 0; i < moves.length; i++) {
  const hasPve = (movePve[i]?.durationMs ?? 0) > 0;
  movesW.u8((mvIdDerived[i] ? MoveFlag.IdDerived : 0) | (hasPve ? MoveFlag.HasPve : 0));
}
movesW.padTo(4);

const evoW = new ByteWriter(4096);
evoW.u32(evolutionRows.length);
evoW.padTo(4);
for (const edge of evolutionRows) evoW.u16(edge.from);
evoW.padTo(4);
for (const edge of evolutionRows) evoW.u16(edge.to);
evoW.padTo(4);
for (const edge of evolutionRows) evoW.u16(edge.candy);
evoW.padTo(4);

const sections: Array<{ id: number; bytes: Uint8Array }> = [
  { id: SectionId.Types, bytes: pad4(typesW.finish()) },
  { id: SectionId.Strings, bytes: pad4(stringsW.finish()) },
  { id: SectionId.Cpm, bytes: pad4(cpmW.finish()) },
  { id: SectionId.TypeChart, bytes: pad4(chartW.finish()) },
  { id: SectionId.Moves, bytes: pad4(movesW.finish()) },
  { id: SectionId.MoveIndices, bytes: pad4(miSection.finish()) },
  { id: SectionId.Species, bytes: pad4(spW.finish()) },
  { id: SectionId.Evolution, bytes: pad4(evoW.finish()) },
];

const tableBytes = HEADER_BYTES + SECTION_ENTRY_BYTES * sections.length;
const total = tableBytes + sections.reduce((a, s) => a + s.bytes.length, 0);
const file = new Uint8Array(total);
const dv = new DataView(file.buffer);

file.set(enc.encode(MAGIC), 0);
dv.setUint8(4, FORMAT_VERSION);
dv.setUint8(5, 0); // language id: english only in the base blob
dv.setUint16(6, sections.length, true);
dv.setUint32(8, 0, true); // reserved

const sectionName = (id: number): string =>
  Object.entries(SectionId).find(([, value]) => value === id)?.[0] ?? String(id);

let cursor = tableBytes;
const composition: Record<string, number> = {};
sections.forEach((s, i) => {
  const base = HEADER_BYTES + i * SECTION_ENTRY_BYTES;
  dv.setUint8(base, s.id);
  dv.setUint32(base + 4, cursor, true);
  dv.setUint32(base + 8, s.bytes.length, true);
  file.set(s.bytes, cursor);
  cursor += s.bytes.length;
  composition[sectionName(s.id)] = s.bytes.length;
});

const sha = createHash("sha256").update(file).digest("hex");
const br = brotliCompressSync(file, { params: { 1: 11, 0: 22 } });
const gz = gzipSync(file, { level: 9 });

// ---- report -----------------------------------------------------------
const kb = (b: number): string => (b / 1024).toFixed(2);
console.log(`source   pvpoke ${kb(rawText.length)} KB   doctor-moves ${kb(doctorMovesText.length)} KB`);
console.log(`         doctor-dataset ${kb(doctorDatasetText.length)} KB   devcontrib ${kb(devText.length)} KB`);
console.log(`species  ${n}   moves ${moves.length}   strings ${dict.length}`);
console.log(
  `pve      ${moves.length - unresolvedPve.length}/${moves.length} moves merged, ` +
    `${CPM_LEVELS} cpm levels, ${typeRows.size} type rows`,
);
console.log(
  `evolution ${evolutionRows.length} edges (${baseEvolutionCount} base + ${shadowEvolutionCount} shadow, ` +
    `${SUPPLEMENTAL_EVOLUTIONS.length} supplemental), ${evolutionLinkedSpecies.size} species linked`,
);
console.log("");
console.log("section            bytes      %");
const totalPayload = sections.reduce((a, s) => a + s.bytes.length, 0);
for (const [name, bytes] of Object.entries(composition)) {
  const pct = ((bytes / totalPayload) * 100).toFixed(1);
  console.log(`${name.padEnd(18)} ${String(bytes).padStart(6)}  ${pct.padStart(5)}%`);
}
console.log("");
console.log(`raw       ${String(file.length).padStart(7)} B  (${kb(file.length)} KB)`);
console.log(`gzip      ${String(gz.length).padStart(7)} B  (${kb(gz.length)} KB)`);
console.log(`brotli    ${String(br.length).padStart(7)} B  (${kb(br.length)} KB)`);
console.log(`sha256    ${sha}`);
if (unknownMoveRefs.size > 0) {
  console.log(`WARN unknown move refs: ${[...unknownMoveRefs].join(", ")}`);
}
if (unresolvedPve.length > 0) {
  console.log(`WARN no PvE stats for ${unresolvedPve.length} moves: ${unresolvedPve.slice(0, 8).join(", ")}`);
}

const outFile = join(OUT_DIR, `pgx-${sha.slice(0, 12)}.bin`);
/** Manifest paths are repo-relative and always POSIX, so CI on Linux can read them. */
const relPath = (p: string): string => p.slice(ROOT.length + 1).replace(/\\/g, "/");

const manifest = {
  format: MAGIC,
  formatVersion: FORMAT_VERSION,
  builtAt: new Date().toISOString(),
  source: {
    pvpoke: {
      file: "pvpoke-gamemaster.json",
      sha256: rawSha,
      bytes: rawText.length,
      licence: "MIT",
    },
    doctorMoves: {
      file: "doctor-moves-enriched.json",
      sha256: createHash("sha256").update(doctorMovesText).digest("hex"),
      bytes: doctorMovesText.length,
      licence: "CC-BY-4.0",
    },
    doctorDataset: {
      file: "doctor-dataset.json",
      sha256: createHash("sha256").update(doctorDatasetText).digest("hex"),
      bytes: doctorDatasetText.length,
      licence: "CC-BY-4.0",
    },
    devcontrib: {
      file: "devcontrib-master.json",
      sha256: createHash("sha256").update(devText).digest("hex"),
      bytes: devText.length,
      licence: "MIT",
    },
  },
  output: { file: relPath(outFile), bytes: file.length, sha256: sha },
  sizes: { raw: file.length, gzip: gz.length, brotli: br.length },
  counts: {
    species: n,
    moves: moves.length,
    strings: dict.length,
    moveIndices: miCursor,
    cpmLevels: CPM_LEVELS,
    evolutions: evolutionRows.length,
  },
  pve: { merged: moves.length - unresolvedPve.length, missing: unresolvedPve.length },
  evolution: {
    edges: evolutionRows.length,
    base: baseEvolutionCount,
    shadow: shadowEvolutionCount,
    linkedSpecies: evolutionLinkedSpecies.size,
    supplemental: SUPPLEMENTAL_EVOLUTIONS.length,
    source: `devcontrib pokemonSettings.evolutionBranch (snapshot 2022-04-13) plus PvPoke family links and one manual Hisuian Goodra correction for ${SUPPLEMENTAL_EVOLUTIONS.length} real GO evolutions missing from the snapshot`,
    note: "standard candy evolutions only; temporary Mega/Primal evolutions use Mega Energy and are excluded; event-only Alolan/Galarian branches are included with normal candy; Kleavor has no GO evolution method; special-cost and Gen 9 non-starter lines without a licensed cost anchor are omitted",
  },
  composition,
  stringTable: { indexBytes: stringIndexBytes, blobBytes: stringBlobBytes },
  gaps: ["no counters/precompute section yet", "raid rotation is maintained by hand, not derived"],
};

if (CHECK) {
  const manifestPath = join(OUT_DIR, "manifest.json");
  if (!existsSync(manifestPath)) {
    console.error("--check: no datasets/manifest.json to compare against");
    process.exit(1);
  }
  const prev = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    output?: { sha256?: string };
  };
  if (prev.output?.sha256 !== sha) {
    console.error(
      `--check FAILED: dataset drift\n  committed ${prev.output?.sha256}\n  rebuilt   ${sha}`,
    );
    process.exit(1);
  }
  console.log("--check OK: rebuilt dataset matches the committed blob");
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(outFile, file);
writeFileSync(join(OUT_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${relPath(outFile)}`);
