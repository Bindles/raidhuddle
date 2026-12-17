import type { Dataset, Species } from "../../src/dataset/reader";
import { computeCp, computeHp } from "../../src/dataset/cp";

export { computeCp, computeHp };

export interface IvResult {
  atk: number;
  def: number;
  sta: number;
  level: number;
  cp: number;
  hp: number;
  /** (atk + def + sta) / 45, 0..1 */
  pct: number;
}

/**
 * Every (atk, def, sta) combination that produces this exact CP and HP at this
 * level. 4,096 combinations, no network, nothing allocated beyond the results.
 */
export function solveIv(
  ds: Dataset,
  species: Species,
  level: number,
  targetCp: number,
  targetHp: number,
): IvResult[] {
  const cpm = ds.cpm(level);
  const out: IvResult[] = [];
  for (let a = 0; a <= 15; a++) {
    for (let d = 0; d <= 15; d++) {
      for (let s = 0; s <= 15; s++) {
        if (computeHp(species, s, cpm) !== targetHp) continue;
        if (computeCp(species, a, d, s, cpm) !== targetCp) continue;
        out.push({ atk: a, def: d, sta: s, level, cp: targetCp, hp: targetHp, pct: (a + d + s) / 45 });
      }
    }
  }
  out.sort((x, y) => y.pct - x.pct || y.atk - x.atk);
  return out;
}

/** Best CP this species can reach at a level (15/15/15). */
export function maxCpAt(ds: Dataset, species: Species, level: number): number {
  return computeCp(species, 15, 15, 15, ds.cpm(level));
}

/** Best HP this species can reach at a level (15 stamina). */
export function maxHpAt(ds: Dataset, species: Species, level: number): number {
  return computeHp(species, 15, ds.cpm(level));
}
