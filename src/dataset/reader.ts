import {
  CPM_SCALE,
  FORMAT_VERSION,
  HEADER_BYTES,
  MAGIC,
  MoveFlag,
  NO_TYPE,
  SECTION_ENTRY_BYTES,
  SectionId,
  SpeciesFlag,
  TYPE_COUNT,
  TYPE_SCALE,
  TYPES,
  cpmHalfLevel,
  deriveMoveId,
  deriveSpeciesId,
  type SectionIdValue,
} from "./format";
import { readVarint } from "./writer";

const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export interface Species {
  index: number;
  dex: number;
  id: string;
  name: string;
  type1: string;
  typeId1: number;
  /** null when the species is single-typed. */
  type2: string | null;
  typeId2: number;
  atk: number;
  def: number;
  hp: number;
  level25cp: number;
  thirdMoveCost: number;
  buddyDistanceKm: number;
  released: boolean;
  shadow: boolean;
  fastMoves: string[];
  chargedMoves: string[];
}

export interface Move {
  index: number;
  id: string;
  name: string;
  type: string;
  typeId: number;
  powerPvp: number;
  energyPvp: number;
  energyGain: number;
  cooldownMs: number;
  turns: number;
  powerPve: number;
  durationMsPve: number;
  energyPve: number;
  hasPve: boolean;
}

export interface DatasetColumns {
  dex: Uint16Array;
  type1: Uint8Array;
  type2: Uint8Array;
  atk: Uint16Array;
  def: Uint16Array;
  hp: Uint16Array;
  level25cp: Uint16Array;
  thirdMoveCost: Uint16Array;
  buddyDistanceKm: Uint8Array;
  flags: Uint8Array;
  nameIdx: Uint16Array;
  idIdx: Uint16Array;
  fastStart: Uint16Array;
  fastCount: Uint8Array;
  chargedStart: Uint16Array;
  chargedCount: Uint8Array;

  moveType: Uint8Array;
  movePowerPvp: Uint8Array;
  moveEnergyPvp: Int8Array;
  moveEnergyGain: Uint8Array;
  moveCooldownMs: Uint16Array;
  moveTurns: Uint8Array;
  moveNameIdx: Uint16Array;
  moveIdIdx: Uint16Array;
  movePowerPve: Uint16Array;
  moveDurationMsPve: Uint16Array;
  moveEnergyPve: Int8Array;
  moveFlags: Uint8Array;

  moveIndices: Uint16Array;
}

export interface EvolutionLink {
  speciesIndex: number;
  candy: number;
}

export interface EvolutionLinks {
  /** Species that evolve into this one, sorted by species index. */
  from: EvolutionLink[];
  /** Species this one evolves into, sorted by species index. */
  to: EvolutionLink[];
}

export interface DatasetStats {
  bytes: number;
  speciesCount: number;
  moveCount: number;
  stringCount: number;
  cpmLevels: number;
  evolutionCount: number;
  sections: Array<{ id: number; offset: number; length: number }>;
}

/** Aligns to 4 bytes, mirroring the writer's per-column padding. */
const align4 = (p: number): number => (p + 3) & ~3;

export class Dataset {
  readonly columns: DatasetColumns;
  readonly stats: DatasetStats;
  /** CP multiplier by whole level: cpmByLevel[0] is level 1. */
  readonly cpmByLevel: Float64Array;
  private readonly typeChart: Uint16Array;
  private readonly bytes: Uint8Array;
  private readonly stringOffsets: Uint32Array;
  private readonly stringBlobStart: number;
  private readonly evoFromStart: Uint32Array;
  private readonly evoFromTo: Uint16Array;
  private readonly evoFromCandy: Uint16Array;
  private readonly evoToStart: Uint32Array;
  private readonly evoToFrom: Uint16Array;
  private readonly evoToCandy: Uint16Array;
  private readonly decoder = new TextDecoder();

  private constructor(
    bytes: Uint8Array,
    columns: DatasetColumns,
    stats: DatasetStats,
    cpmByLevel: Float64Array,
    typeChart: Uint16Array,
    stringOffsets: Uint32Array,
    stringBlobStart: number,
    evolution: {
      fromStart: Uint32Array;
      fromTo: Uint16Array;
      fromCandy: Uint16Array;
      toStart: Uint32Array;
      toFrom: Uint16Array;
      toCandy: Uint16Array;
    },
  ) {
    this.bytes = bytes;
    this.columns = columns;
    this.stats = stats;
    this.cpmByLevel = cpmByLevel;
    this.typeChart = typeChart;
    this.stringOffsets = stringOffsets;
    this.stringBlobStart = stringBlobStart;
    this.evoFromStart = evolution.fromStart;
    this.evoFromTo = evolution.fromTo;
    this.evoFromCandy = evolution.fromCandy;
    this.evoToStart = evolution.toStart;
    this.evoToFrom = evolution.toFrom;
    this.evoToCandy = evolution.toCandy;
  }

  static open(buffer: ArrayBuffer): Dataset {
    if (!LITTLE_ENDIAN_HOST) throw new Error("PGX3 requires a little-endian host");

    const bytes = new Uint8Array(buffer);
    if (bytes.length < HEADER_BYTES) throw new Error("PGX3: file too short");

    const magic = String.fromCharCode(
      bytes[0] ?? 0,
      bytes[1] ?? 0,
      bytes[2] ?? 0,
      bytes[3] ?? 0,
    );
    if (magic !== MAGIC) throw new Error(`PGX3: bad magic ${JSON.stringify(magic)}`);

    const version = bytes[4] ?? 0;
    if (version !== FORMAT_VERSION) {
      throw new Error(`PGX3: unsupported format version ${version}`);
    }

    const sectionCount = (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8);
    const dv = new DataView(buffer);

    const table = new Map<number, { offset: number; length: number }>();
    for (let i = 0; i < sectionCount; i++) {
      const base = HEADER_BYTES + i * SECTION_ENTRY_BYTES;
      const id = bytes[base] ?? 0;
      const offset = dv.getUint32(base + 4, true);
      const length = dv.getUint32(base + 8, true);
      if (offset + length > bytes.length) throw new Error(`PGX3: section ${id} out of range`);
      table.set(id, { offset, length });
    }

    const need = (id: SectionIdValue): { offset: number; length: number } => {
      const s = table.get(id);
      if (!s) throw new Error(`PGX3: missing section ${id}`);
      return s;
    };

    // ---- strings (length-prefixed; absolute offsets rebuilt here) ------
    const strSection = need(SectionId.Strings);
    const strDv = new DataView(buffer, strSection.offset, strSection.length);
    const stringCount = strDv.getUint32(0, true);
    const lengths = new Uint32Array(stringCount);
    const sectionBytes = new Uint8Array(buffer, strSection.offset, strSection.length);
    let cursor = 4;
    let blobBytes = 0;
    for (let i = 0; i < stringCount; i++) {
      const [len, next] = readVarint(sectionBytes, cursor);
      lengths[i] = len;
      blobBytes += len;
      cursor = next;
    }
    const stringOffsets = new Uint32Array(stringCount + 1);
    let running = 0;
    for (let i = 0; i < stringCount; i++) {
      stringOffsets[i] = running;
      running += lengths[i] ?? 0;
    }
    stringOffsets[stringCount] = running;
    if (running !== blobBytes) throw new Error("PGX3: string table length mismatch");
    const stringBlobStart = strSection.offset + cursor;

    // ---- species -------------------------------------------------------
    const sp = need(SectionId.Species);
    const n = new DataView(buffer, sp.offset, 4).getUint32(0, true);
    let p = sp.offset + 4;
    const take = <T>(width: number, make: (b: ArrayBuffer, o: number, l: number) => T): T => {
      p = align4(p);
      const t = make(buffer, p, n);
      p += n * width;
      return t;
    };
    const spColumns = {
      dex: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      type1: take(1, (b, o, l) => new Uint8Array(b, o, l)),
      type2: take(1, (b, o, l) => new Uint8Array(b, o, l)),
      atk: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      def: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      hp: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      level25cp: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      thirdMoveCost: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      buddyDistanceKm: take(1, (b, o, l) => new Uint8Array(b, o, l)),
      flags: take(1, (b, o, l) => new Uint8Array(b, o, l)),
      nameIdx: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      idIdx: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      fastStart: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      fastCount: take(1, (b, o, l) => new Uint8Array(b, o, l)),
      chargedStart: take(2, (b, o, l) => new Uint16Array(b, o, l)),
      chargedCount: take(1, (b, o, l) => new Uint8Array(b, o, l)),
    };

    // ---- moves ---------------------------------------------------------
    const mv = need(SectionId.Moves);
    const m = new DataView(buffer, mv.offset, 4).getUint32(0, true);
    let q = mv.offset + 4;
    const takeMove = <T>(
      width: number,
      make: (b: ArrayBuffer, o: number, l: number) => T,
    ): T => {
      q = align4(q);
      const t = make(buffer, q, m);
      q += m * width;
      return t;
    };
    const mvColumns = {
      moveType: takeMove(1, (b, o, l) => new Uint8Array(b, o, l)),
      movePowerPvp: takeMove(1, (b, o, l) => new Uint8Array(b, o, l)),
      moveEnergyPvp: takeMove(1, (b, o, l) => new Int8Array(b, o, l)),
      moveEnergyGain: takeMove(1, (b, o, l) => new Uint8Array(b, o, l)),
      moveCooldownMs: takeMove(2, (b, o, l) => new Uint16Array(b, o, l)),
      moveTurns: takeMove(1, (b, o, l) => new Uint8Array(b, o, l)),
      moveNameIdx: takeMove(2, (b, o, l) => new Uint16Array(b, o, l)),
      moveIdIdx: takeMove(2, (b, o, l) => new Uint16Array(b, o, l)),
      movePowerPve: takeMove(2, (b, o, l) => new Uint16Array(b, o, l)),
      moveDurationMsPve: takeMove(2, (b, o, l) => new Uint16Array(b, o, l)),
      moveEnergyPve: takeMove(1, (b, o, l) => new Int8Array(b, o, l)),
      moveFlags: takeMove(1, (b, o, l) => new Uint8Array(b, o, l)),
    };

    // ---- move index list ----------------------------------------------
    const mi = need(SectionId.MoveIndices);
    const miCount = new DataView(buffer, mi.offset, 4).getUint32(0, true);
    const moveIndices = new Uint16Array(buffer, mi.offset + 4, miCount);

    // ---- cp multipliers ------------------------------------------------
    const cpmSection = need(SectionId.Cpm);
    const cpmLevels = bytes[cpmSection.offset] ?? 0;
    const cpmRaw = new Uint32Array(
      buffer,
      align4(cpmSection.offset + 1),
      cpmLevels,
    );
    const cpmByLevel = new Float64Array(cpmLevels);
    for (let i = 0; i < cpmLevels; i++) cpmByLevel[i] = (cpmRaw[i] ?? 0) / CPM_SCALE;

    // ---- type chart -----------------------------------------------------
    const chartSection = need(SectionId.TypeChart);
    const typeChart = new Uint16Array(
      buffer,
      chartSection.offset,
      TYPE_COUNT * TYPE_COUNT,
    );

    // ---- evolution ------------------------------------------------------
    const evoSection = need(SectionId.Evolution);
    const evoCount = new DataView(buffer, evoSection.offset, 4).getUint32(0, true);
    let e = evoSection.offset + 4;
    const takeEvo = (): Uint16Array => {
      e = align4(e);
      const arr = new Uint16Array(buffer, e, evoCount);
      e += evoCount * 2;
      return arr;
    };
    const evoFrom = takeEvo();
    const evoTo = takeEvo();
    const evoCandy = takeEvo();
    if (e > evoSection.offset + evoSection.length) {
      throw new Error("PGX3: evolution section truncated");
    }

    const fromStart = new Uint32Array(n + 1);
    const toStart = new Uint32Array(n + 1);
    for (let i = 0; i < evoCount; i++) {
      const from = evoFrom[i] ?? 0;
      const to = evoTo[i] ?? 0;
      const candy = evoCandy[i] ?? 0;
      if (from >= n || to >= n) throw new Error(`PGX3: evolution edge ${i} out of range`);
      if (from === to) throw new Error(`PGX3: evolution edge ${i} is a self-loop`);
      if (candy <= 0) throw new Error(`PGX3: evolution edge ${i} has no candy cost`);
      // The writer sorts edges by from then to; checking it here means callers
      // and UI code can rely on deterministic order without sorting.
      if (i > 0) {
        const prevFrom = evoFrom[i - 1] ?? 0;
        const prevTo = evoTo[i - 1] ?? 0;
        if (from < prevFrom || (from === prevFrom && to <= prevTo)) {
          throw new Error("PGX3: evolution edges are not strictly sorted");
        }
      }
      fromStart[from + 1] = (fromStart[from + 1] ?? 0) + 1;
      toStart[to + 1] = (toStart[to + 1] ?? 0) + 1;
    }
    for (let i = 0; i < n; i++) {
      fromStart[i + 1] = (fromStart[i + 1] ?? 0) + (fromStart[i] ?? 0);
      toStart[i + 1] = (toStart[i + 1] ?? 0) + (toStart[i] ?? 0);
    }
    const evoFromTo = new Uint16Array(evoCount);
    const evoFromCandy = new Uint16Array(evoCount);
    const evoToFrom = new Uint16Array(evoCount);
    const evoToCandy = new Uint16Array(evoCount);
    const fromPos = Uint32Array.from(fromStart.subarray(0, n));
    const toPos = Uint32Array.from(toStart.subarray(0, n));
    for (let i = 0; i < evoCount; i++) {
      const from = evoFrom[i] ?? 0;
      const to = evoTo[i] ?? 0;
      const candy = evoCandy[i] ?? 0;
      const fp = fromPos[from] ?? 0;
      evoFromTo[fp] = to;
      evoFromCandy[fp] = candy;
      fromPos[from] = fp + 1;
      const tp = toPos[to] ?? 0;
      evoToFrom[tp] = from;
      evoToCandy[tp] = candy;
      toPos[to] = tp + 1;
    }
    // Reject cycles once on open so chain rendering cannot loop.
    const indegree = new Uint16Array(n);
    for (let i = 0; i < evoCount; i++) {
      const to = evoTo[i] ?? 0;
      indegree[to] = (indegree[to] ?? 0) + 1;
    }
    const queue: number[] = [];
    for (let i = 0; i < n; i++) if ((indegree[i] ?? 0) === 0) queue.push(i);
    let visited = 0;
    for (let q = 0; q < queue.length; q++) {
      const cur = queue[q] ?? 0;
      visited++;
      for (let p = fromStart[cur] ?? 0; p < (fromStart[cur + 1] ?? 0); p++) {
        const next = evoFromTo[p] ?? 0;
        const d = (indegree[next] ?? 0) - 1;
        indegree[next] = d;
        if (d === 0) queue.push(next);
      }
    }
    if (visited !== n) throw new Error("PGX3: evolution graph contains a cycle");

    const columns: DatasetColumns = { ...spColumns, ...mvColumns, moveIndices };
    const sections = [...table.entries()]
      .map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => a.offset - b.offset);

    return new Dataset(
      bytes,
      columns,
      {
        bytes: bytes.length,
        speciesCount: n,
        moveCount: m,
        stringCount,
        cpmLevels,
        evolutionCount: evoCount,
        sections,
      },
      cpmByLevel,
      typeChart,
      stringOffsets,
      stringBlobStart,
      {
        fromStart,
        fromTo: evoFromTo,
        fromCandy: evoFromCandy,
        toStart,
        toFrom: evoToFrom,
        toCandy: evoToCandy,
      },
    );
  }

  /** Direct evolution links for one species. Only call for display or checks. */
  evolutionLinks(index: number): EvolutionLinks {
    if (!Number.isInteger(index) || index < 0 || index >= this.stats.speciesCount) {
      throw new RangeError(`evolutionLinks: species index ${index} out of range`);
    }
    const from: EvolutionLink[] = [];
    for (let i = this.evoToStart[index] ?? 0; i < (this.evoToStart[index + 1] ?? 0); i++) {
      from.push({ speciesIndex: this.evoToFrom[i] ?? 0, candy: this.evoToCandy[i] ?? 0 });
    }
    const to: EvolutionLink[] = [];
    for (let i = this.evoFromStart[index] ?? 0; i < (this.evoFromStart[index + 1] ?? 0); i++) {
      to.push({ speciesIndex: this.evoFromTo[i] ?? 0, candy: this.evoFromCandy[i] ?? 0 });
    }
    return { from, to };
  }

  /** Highest trainer level the dataset carries. */
  get maxLevel(): number {
    return this.cpmByLevel.length;
  }

  /** Dictionary lookup. Allocates one string; call it for display, not in loops. */
  string(index: number): string {
    const end = this.stringOffsets[index + 1];
    const start = this.stringOffsets[index];
    if (start === undefined || end === undefined) return "";
    return this.decoder.decode(
      new Uint8Array(this.bytes.buffer, this.stringBlobStart + start, end - start),
    );
  }

  /**
   * CP multiplier at any level in 0.5 steps. Whole levels come straight from
   * the file; a half level is the quadratic mean of its neighbours, which is
   * exactly how the client computes it.
   */
  cpm(level: number): number {
    if (!Number.isFinite(level) || level < 1 || level > this.maxLevel) {
      throw new RangeError(`cpm: level ${level} outside 1..${this.maxLevel}`);
    }
    const whole = Math.floor(level);
    const lower = this.cpmByLevel[whole - 1] ?? 0;
    if (level === whole) return lower;
    const upper = this.cpmByLevel[whole] ?? lower;
    return cpmHalfLevel(lower, upper);
  }

  /** Damage multiplier of `attackType` against `defendType`, both type ids. */
  typeEffectiveness(attackType: number, defendType: number): number {
    if (attackType < 0 || attackType >= TYPE_COUNT) return 1;
    if (defendType === NO_TYPE || defendType < 0 || defendType >= TYPE_COUNT) return 1;
    const v = this.typeChart[attackType * TYPE_COUNT + defendType] ?? TYPE_SCALE;
    return v / TYPE_SCALE;
  }

  /** Combined multiplier of one attacking type against a defender's typing. */
  effectivenessAgainst(attackType: number, species: Species): number {
    return (
      this.typeEffectiveness(attackType, species.typeId1) *
      this.typeEffectiveness(attackType, species.typeId2)
    );
  }

  private moveId(index: number): string {
    const c = this.columns;
    if (((c.moveFlags[index] ?? 0) & MoveFlag.IdDerived) !== 0) {
      return deriveMoveId(this.string(c.moveNameIdx[index] ?? 0));
    }
    return this.string(c.moveIdIdx[index] ?? 0);
  }

  speciesAt(index: number): Species {
    const c = this.columns;
    const t1 = c.type1[index] ?? 0;
    const t2 = c.type2[index] ?? NO_TYPE;
    const fastStart = c.fastStart[index] ?? 0;
    const chargedStart = c.chargedStart[index] ?? 0;
    const flags = c.flags[index] ?? 0;

    const fastMoves: string[] = [];
    for (let i = 0; i < (c.fastCount[index] ?? 0); i++) {
      const moveIdx = c.moveIndices[fastStart + i];
      if (moveIdx !== undefined) fastMoves.push(this.moveId(moveIdx));
    }
    const chargedMoves: string[] = [];
    for (let i = 0; i < (c.chargedCount[index] ?? 0); i++) {
      const moveIdx = c.moveIndices[chargedStart + i];
      if (moveIdx !== undefined) chargedMoves.push(this.moveId(moveIdx));
    }

    const name = this.string(c.nameIdx[index] ?? 0);

    return {
      index,
      dex: c.dex[index] ?? 0,
      id:
        (flags & SpeciesFlag.IdDerived) !== 0
          ? deriveSpeciesId(name)
          : this.string(c.idIdx[index] ?? 0),
      name,
      type1: TYPES[t1] ?? "normal",
      typeId1: t1,
      type2: t2 === NO_TYPE ? null : (TYPES[t2] ?? null),
      typeId2: t2,
      atk: c.atk[index] ?? 0,
      def: c.def[index] ?? 0,
      hp: c.hp[index] ?? 0,
      level25cp: c.level25cp[index] ?? 0,
      thirdMoveCost: (c.thirdMoveCost[index] ?? 0) * 100,
      buddyDistanceKm: c.buddyDistanceKm[index] ?? 0,
      released: (flags & SpeciesFlag.Released) !== 0,
      shadow: (flags & SpeciesFlag.Shadow) !== 0,
      fastMoves,
      chargedMoves,
    };
  }

  moveAt(index: number): Move {
    const c = this.columns;
    const flags = c.moveFlags[index] ?? 0;
    return {
      index,
      id: this.moveId(index),
      name: this.string(c.moveNameIdx[index] ?? 0),
      type: TYPES[c.moveType[index] ?? 0] ?? "normal",
      typeId: c.moveType[index] ?? 0,
      powerPvp: c.movePowerPvp[index] ?? 0,
      energyPvp: c.moveEnergyPvp[index] ?? 0,
      energyGain: c.moveEnergyGain[index] ?? 0,
      cooldownMs: c.moveCooldownMs[index] ?? 0,
      turns: c.moveTurns[index] ?? 0,
      powerPve: c.movePowerPve[index] ?? 0,
      durationMsPve: c.moveDurationMsPve[index] ?? 0,
      energyPve: c.moveEnergyPve[index] ?? 0,
      hasPve: (flags & MoveFlag.HasPve) !== 0,
    };
  }
}
