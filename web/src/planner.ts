import type { Dataset, Move, Species } from "../../src/dataset/reader";

export interface PowerUpCost {
  stardust: number;
  candy: number;
  xlCandy: number;
}

export const MAX_LEVEL = 50 as const;

/**
 * Raid-boss Attack/Defence multiplier by tier. Bosses do not use a trainer
 * level: their stats are (base + 15) x CPM of the tier. Tier 5 and Mega share
 * 0.79, Tier 3 is 0.73, Tier 1 is 0.5974.
 */
export const RAID_BOSS_CPM = { 1: 0.5974, 3: 0.73, 5: 0.79 } as const;

export type BossTier = keyof typeof RAID_BOSS_CPM;

interface CostStep {
  stardust: number;
  candy: number;
  xlCandy: number;
}

/**
 * Cost of one half-level power-up, grouped by the level the group starts at.
 * Values from the community-maintained power-up table (Bulbapedia, Fandom,
 * PokeTools and GO Hub agree). Regular candy is used up to level 40; Candy XL
 * starts at the 40 -> 40.5 step.
 */
const COST_GROUPS: ReadonlyArray<readonly [fromLevel: number, stardust: number, candy: number, xlCandy: number]> = [
  [1, 200, 1, 0],
  [3, 400, 1, 0],
  [5, 600, 1, 0],
  [7, 800, 1, 0],
  [9, 1000, 1, 0],
  [11, 1300, 2, 0],
  [13, 1600, 2, 0],
  [15, 1900, 2, 0],
  [17, 2200, 2, 0],
  [19, 2500, 2, 0],
  [21, 3000, 3, 0],
  [23, 3500, 3, 0],
  [25, 4000, 3, 0],
  [26, 4000, 4, 0],
  [27, 4500, 4, 0],
  [29, 5000, 4, 0],
  [31, 6000, 6, 0],
  [33, 7000, 8, 0],
  [35, 8000, 10, 0],
  [37, 9000, 12, 0],
  [39, 10000, 15, 0],
  [40, 10000, 0, 10],
  [41, 11000, 0, 10],
  [42, 11000, 0, 12],
  [43, 12000, 0, 12],
  [44, 12000, 0, 15],
  [45, 13000, 0, 15],
  [46, 13000, 0, 17],
  [47, 14000, 0, 17],
  [48, 14000, 0, 20],
  [49, 15000, 0, 20],
];

/** One entry per half-level step from level 1 to 49.5 (98 steps). */
const STEPS: readonly CostStep[] = (() => {
  const steps: CostStep[] = [];
  for (let g = 0; g < COST_GROUPS.length; g++) {
    const group = COST_GROUPS[g];
    if (!group) continue;
    const [from, stardust, candy, xlCandy] = group;
    const to = COST_GROUPS[g + 1]?.[0] ?? MAX_LEVEL;
    for (let level = from; level < to; level += 0.5) {
      steps.push({ stardust, candy, xlCandy });
    }
  }
  return steps;
})();

function assertLevel(level: number, name: string): void {
  if (!Number.isFinite(level) || level < 1 || level > MAX_LEVEL || !Number.isInteger(level * 2)) {
    throw new RangeError(`${name}: level ${level} must be a half step in 1..${MAX_LEVEL}`);
  }
}

const stepIndex = (level: number): number => Math.round((level - 1) * 2);

/** Total cost to power one Pokémon from `fromLevel` to `toLevel`, in 0.5 steps. */
export function powerUpCost(fromLevel: number, toLevel: number): PowerUpCost {
  assertLevel(fromLevel, "powerUpCost");
  assertLevel(toLevel, "powerUpCost");
  if (toLevel <= fromLevel) return { stardust: 0, candy: 0, xlCandy: 0 };

  let stardust = 0;
  let candy = 0;
  let xlCandy = 0;
  for (let k = stepIndex(fromLevel); k < stepIndex(toLevel); k++) {
    const step = STEPS[k];
    if (!step) throw new RangeError(`powerUpCost: missing step at index ${k}`);
    stardust += step.stardust;
    candy += step.candy;
    xlCandy += step.xlCandy;
  }
  return { stardust, candy, xlCandy };
}

/** Cost for `count` team members, each powered through the same level range. */
export function teamBuildCost(count: number, fromLevel: number, toLevel: number): PowerUpCost {
  if (!Number.isInteger(count) || count < 0 || count > 6) {
    throw new RangeError(`teamBuildCost: count ${count} must be an integer in 0..6`);
  }
  const one = powerUpCost(fromLevel, toLevel);
  return {
    stardust: one.stardust * count,
    candy: one.candy * count,
    xlCandy: one.xlCandy * count,
  };
}

export interface Breakpoint {
  level: number;
  damage: number;
}

/**
 * Damage of one fast-move hit in a raid, using the game's per-hit shape:
 *
 *   floor(0.5 x power x atk / def x STAB x effectiveness) + 1
 *
 * The +1 sits outside the floor, so the smallest hit is 1. Weather, friendship
 * and shadow bonuses are not included; this is the neutral baseline.
 */
function hitDamage(
  species: Species,
  fast: Move,
  boss: Species,
  ds: Dataset,
  level: number,
  ivAtk: number,
  bossTier: BossTier,
): number {
  const atk = (species.atk + ivAtk) * ds.cpm(level);
  const def = (boss.def + 15) * RAID_BOSS_CPM[bossTier];
  const stab = fast.typeId === species.typeId1 || fast.typeId === species.typeId2 ? 1.2 : 1;
  const eff = ds.effectivenessAgainst(fast.typeId, boss);
  return Math.floor(0.5 * fast.powerPve * (atk / def) * stab * eff) + 1;
}

function checkBreakpointInputs(fast: Move, ivAtk: number, bossTier: number): void {
  if (!fast.hasPve || fast.powerPve <= 0) {
    throw new RangeError(`fast move ${fast.id} has no PvE power`);
  }
  if (!Number.isInteger(ivAtk) || ivAtk < 0 || ivAtk > 15) {
    throw new RangeError(`ivAtk ${ivAtk} must be an integer in 0..15`);
  }
  if (!(bossTier in RAID_BOSS_CPM)) {
    throw new RangeError(`bossTier ${bossTier} must be 1, 3 or 5`);
  }
}

/**
 * Every half level where the fast move's hit damage is strictly higher than at
 * the previous half level. Level 1 has no previous level, so it is not listed.
 */
export function fastBreakpoints(
  species: Species,
  fast: Move,
  boss: Species,
  ds: Dataset,
  ivAtk = 15,
  bossTier: 1 | 3 | 5 = 5,
): Breakpoint[] {
  checkBreakpointInputs(fast, ivAtk, bossTier);
  const out: Breakpoint[] = [];
  let prev = 0;
  for (let level = 1; level <= MAX_LEVEL; level += 0.5) {
    const damage = hitDamage(species, fast, boss, ds, level, ivAtk, bossTier);
    if (level > 1 && damage > prev) out.push({ level, damage });
    prev = damage;
  }
  return out;
}

/** First breakpoint strictly above `afterLevel`, or null when there is none. */
export function nextBreakpoint(
  species: Species,
  fast: Move,
  boss: Species,
  ds: Dataset,
  afterLevel: number,
  ivAtk = 15,
  bossTier: 1 | 3 | 5 = 5,
): Breakpoint | null {
  assertLevel(afterLevel, "nextBreakpoint");
  const points = fastBreakpoints(species, fast, boss, ds, ivAtk, bossTier);
  return points.find((p) => p.level > afterLevel) ?? null;
}
