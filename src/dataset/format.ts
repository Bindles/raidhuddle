/**
 * PGX3 — packed reference dataset format.
 *
 * Design rules (see docs/plan, section 6):
 *  - Fixed-width columns only, so the reader can take zero-copy typed-array
 *    views over the file. No per-row parsing, no object allocation on read.
 *  - Every multi-byte value is little-endian and every column is 4-byte
 *    aligned, which is what makes `new Uint16Array(buf, off, n)` legal.
 *  - Strings live in one dictionary keyed by index; columns reference the
 *    dictionary with u16 indices instead of storing text per row.
 *  - Nothing here is computed at request time. Type chart, CP multipliers and
 *    PvE move stats are all resolved in the build.
 */

export const MAGIC = "PGX3";
export const FORMAT_VERSION = 3;

/** Header: magic(4) + formatVersion(1) + langId(1) + sectionCount(2) + reserved(4). */
export const HEADER_BYTES = 12;
/** Section table entry: id(1) + pad(3) + offset(4) + length(4). */
export const SECTION_ENTRY_BYTES = 12;

export const SectionId = {
  Types: 1,
  Strings: 2,
  Moves: 3,
  MoveIndices: 4,
  Species: 5,
  Cpm: 6,
  TypeChart: 7,
  Evolution: 8,
} as const;

export type SectionIdValue = (typeof SectionId)[keyof typeof SectionId];

/** The 18 in-game types, in the game master's canonical order. Index = type id. */
export const TYPES = [
  "normal",
  "fighting",
  "flying",
  "poison",
  "ground",
  "rock",
  "bug",
  "ghost",
  "steel",
  "fire",
  "water",
  "grass",
  "electric",
  "psychic",
  "ice",
  "dragon",
  "dark",
  "fairy",
] as const;

export const TYPE_COUNT = TYPES.length;
export const NO_TYPE = 255;

/** Species flag bits. */
export const SpeciesFlag = {
  Released: 1 << 0,
  Shadow: 1 << 1,
  /** The id is mechanically derived from the display name; idIdx is 0. */
  IdDerived: 1 << 2,
} as const;

/** Move flag bits. */
export const MoveFlag = {
  /** The id is mechanically derived from the display name; idIdx is 0. */
  IdDerived: 1 << 0,
  /** PvE stats were merged from the game master. */
  HasPve: 1 << 1,
} as const;

/**
 * Stable-key derivation. 1,742 of 1,753 species and nearly every move have an
 * id that is just their name through this transform, so the dataset stores the
 * exceptions only (~150 bytes) instead of ~19 KB of duplicated text. Build and
 * reader MUST use this one function so the two can never drift.
 */
const COMBINING_MARKS = /[\u0300-\u036f]/g;
const NON_ALNUM_RUN = /[^a-z0-9]+/g;
const EDGE_SEPARATORS = /^_+|_+$/g;

function slug(name: string): string {
  return name
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(NON_ALNUM_RUN, "_")
    .replace(EDGE_SEPARATORS, "");
}

/** "Venusaur (Shadow)" -> "venusaur_shadow"; "Nidoran♀" -> "nidoran" */
export function deriveSpeciesId(name: string): string {
  return slug(name);
}

/** "Vine Whip" -> "VINE_WHIP" */
export function deriveMoveId(name: string): string {
  return slug(name).toUpperCase();
}

/**
 * CP multiplier lookup. The game master stores whole levels only; a half level
 * is the quadratic mean of the two neighbours, which is exact and matches the
 * in-game value. Stored as u32 in units of 1e-8, which puts the absolute error
 * far below anything the CP formula can notice.
 */
export const CPM_SCALE = 1e8;

export function cpmHalfLevel(lower: number, upper: number): number {
  return Math.sqrt((lower * lower + upper * upper) / 2);
}

/** Type-chart scalars are stored as u16 of the multiplier x 10000 (3906 = 0.390625). */
export const TYPE_SCALE = 10000;

/**
 * Species section layout, all columns stored one after another:
 *
 *   u32 count
 *   u16[(count)] dex
 *   u8 [(count)] type1
 *   u8 [(count)] type2          (NO_TYPE = single-typed)
 *   u16[(count)] atk
 *   u16[(count)] def
 *   u16[(count)] hp
 *   u16[(count)] level25cp       (CP at level 25, for raid-catch appraisal)
 *   u16[(count)] thirdMoveCost100 (stardust / 100 — the real values run to
 *                                  100,000, which does not fit in u16)
 *   u8 [(count)] buddyDistanceKm
 *   u8 [(count)] flags
 *   u16[(count)] nameIdx         (dictionary index, display name)
 *   u16[(count)] idIdx           (0 when SpeciesFlag.IdDerived)
 *   u16[(count)] fastStart       (index into MoveIndices)
 *   u8 [(count)] fastCount
 *   u16[(count)] chargedStart    (index into MoveIndices)
 *   u8 [(count)] chargedCount
 */
export const SPECIES_COUNT_BYTES = 4;

/**
 * Evolution section layout (directed edges, sorted by fromSpecies then
 * toSpecies; the reader validates the order and rejects cycles):
 *
 *   u32 count
 *   u16[(count)] fromSpecies  (species index)
 *   u16[(count)] toSpecies    (species index)
 *   u16[(count)] candyCost    (normal candy cost, > 0)
 */
export const EVOLUTION_COUNT_BYTES = 4;

/**
 * Moves section layout:
 *
 *   u32 count
 *   u8 [(count)] type
 *   u8 [(count)] powerPvp
 *   i8 [(count)] energyPvp      (negative = cost)
 *   u8 [(count)] energyGain     (fast moves, PvP)
 *   u16[(count)] cooldownMs     (PvP duration)
 *   u8 [(count)] turns
 *   u16[(count)] nameIdx
 *   u16[(count)] idIdx          (0 when MoveFlag.IdDerived)
 *   u16[(count)] powerPve       (0 when MoveFlag.HasPve is unset)
 *   u16[(count)] durationMsPve  (0 when MoveFlag.HasPve is unset)
 *   i8 [(count)] energyPve      (PvE energy delta: + gain, - cost)
 *   u8 [(count)] flags
 */
export const MOVES_COUNT_BYTES = 4;

/**
 * Strings section layout:
 *
 *   u32 count
 *   varint[(count)] byte length of each string, in index order
 *   utf8 blob
 *
 * Absolute offsets are rebuilt once on open (cheap single pass) instead of
 * being stored as u32 per entry, which saves ~11KB of file before brotli.
 */
export const STRINGS_COUNT_BYTES = 4;

/** MoveIndices section: u32 count, then u16[count] move indexes. */
export const MOVE_INDICES_COUNT_BYTES = 4;

/**
 * Cpm section: u8 count, pad to 4, then u32[count] of CPM x 1e7.
 * Index 0 is level 1; the last index is the level cap (50).
 */
export const CPM_COUNT_BYTES = 1;

/**
 * TypeChart section: u16[TYPE_COUNT * TYPE_COUNT] of multiplier x 1000,
 * row-major, [attackType][defendType].
 */
export const TYPE_CHART_BYTES = TYPE_COUNT * TYPE_COUNT * 2;

/** Types section: u8 count, then count x (u8 len + utf8). */
