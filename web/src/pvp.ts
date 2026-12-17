import type { Dataset, Species } from "../../src/dataset/reader";
import { computeHp } from "../../src/dataset/cp";

/**
 * Two stat products closer than this (relative) are the same quality of spread.
 * 1e-9 is far above double-precision noise on these products and far below one
 * IV point, so it separates ties from real gaps. Ties are common now that HP is
 * floored to an integer, which is why every ranking path shares this tolerance.
 */
const TIE = 1e-9;

const betterThan = (a: number, b: number): boolean => a > b * (1 + TIE);

export interface Spread {
  atk: number;
  def: number;
  sta: number;
  level: number;
  cp: number;
  /** atk stat x def stat x battle HP at this level — the quantity leagues rank on. */
  product: number;
  rank: number;
  /** product / best product, 0..1 */
  ratio: number;
}

export interface SpreadRank {
  rank: number;
  total: number;
  /** This spread's stat product divided by the best possible one, 0..1. */
  ratio: number;
  level: number;
  cp: number;
  hp: number;
  /** Effective attack and defence at the league level, unrounded as the game uses them. */
  atkStat: number;
  defStat: number;
  best: { atk: number; def: number; sta: number; level: number; cp: number };
}

/** CP multiplier for every half level, indexed by (level - 1) * 2. */
const cpmTables = new WeakMap<Dataset, Float64Array>();

function cpmTable(ds: Dataset): Float64Array {
  const cached = cpmTables.get(ds);
  if (cached) return cached;

  const steps = Math.round((ds.maxLevel - 1) * 2) + 1;
  const table = new Float64Array(steps);
  for (let k = 0; k < steps; k++) table[k] = ds.cpm(1 + k / 2);
  cpmTables.set(ds, table);
  return table;
}

function cpWith(species: Species, a: number, d: number, s: number, cpm: number): number {
  return Math.max(
    10,
    Math.floor(
      ((species.atk + a) * Math.sqrt(species.def + d) * Math.sqrt(species.hp + s) * cpm * cpm) /
        10,
    ),
  );
}

interface Fit {
  index: number;
  cp: number;
  cpm: number;
}

/**
 * Highest half level whose CP stays under the cap. CP is monotonic in level, so
 * a binary search over ~100 steps replaces a linear scan of the same table for
 * each of the 4,096 IV combinations.
 */
function fitLevel(
  species: Species,
  a: number,
  d: number,
  s: number,
  cpCap: number,
  cpms: Float64Array,
): Fit | null {
  let lo = 0;
  let hi = cpms.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cpWith(species, a, d, s, cpms[mid] ?? 0) <= cpCap) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best < 0) return null;
  const cpm = cpms[best] ?? 0;
  return { index: best, cp: cpWith(species, a, d, s, cpm), cpm };
}

/**
 * Stat product as the leagues rank it: attack and defence unrounded, battle HP
 * floored with a minimum of 10. That asymmetry is the published formula and it
 * is not cosmetic — flooring HP changes which spread is rank 1 for a meaningful
 * share of species, and it is the number pvpivs and Poke Genie show.
 */
function productAt(species: Species, a: number, d: number, s: number, cpm: number): number {
  return (species.atk + a) * cpm * ((species.def + d) * cpm) * computeHp(species, s, cpm);
}

/**
 * Every valid spread for one species and cap, visited in IV order. Both callers
 * need the same 4,096-entry walk over the same table, so they share one loop
 * rather than each keeping a copy of the level search.
 */
function forEachSpread(
  ds: Dataset,
  species: Species,
  cpCap: number,
  visit: (a: number, d: number, s: number, fit: Fit, product: number) => void,
): void {
  const cpms = cpmTable(ds);
  for (let a = 0; a <= 15; a++) {
    for (let d = 0; d <= 15; d++) {
      for (let s = 0; s <= 15; s++) {
        const fit = fitLevel(species, a, d, s, cpCap, cpms);
        if (!fit) continue;
        visit(a, d, s, fit, productAt(species, a, d, s, fit.cpm));
      }
    }
  }
}

/**
 * Best IV spreads for a CP-capped league, one rank per IV combination.
 *
 * Each candidate is pushed to the highest level that stays under the cap, then
 * ranked by stat product. The level search is a binary search per IV combo
 * (CP is monotonic in level), so this is ~28k cheap evaluations rather than
 * 320k, which keeps it interactive on a phone.
 */
export function bestSpreads(ds: Dataset, species: Species, cpCap: number, take = 5): Spread[] {
  const all: Array<Omit<Spread, "rank" | "ratio">> = [];

  forEachSpread(ds, species, cpCap, (a, d, s, fit, product) => {
    all.push({
      atk: a,
      def: d,
      sta: s,
      level: 1 + fit.index / 2,
      cp: fit.cp,
      product,
    });
  });

  all.sort((x, y) => y.product - x.product);
  const bestProduct = all[0]?.product ?? 1;

  // Competition ranking: tied spreads share a rank and the next rank skips, so
  // the list and `rankSpread` always report the same number for the same IVs.
  const out: Spread[] = [];
  let rank = 0;
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < Math.min(take, all.length); i++) {
    const x = all[i];
    if (!x) continue;
    if (i === 0 || betterThan(prev, x.product)) rank = i + 1;
    prev = x.product;
    out.push({ ...x, rank, ratio: x.product / bestProduct });
  }
  return out;
}

/**
 * Where one specific IV spread lands among all 4,096 — the number every
 * collector wants and the one thing a simulator cannot give you exactly.
 *
 * One pass, no allocation: count the spreads with a strictly better product
 * while remembering the best one.
 */
export function rankSpread(
  ds: Dataset,
  species: Species,
  cpCap: number,
  atk: number,
  def: number,
  sta: number,
): SpreadRank | null {
  const mine = fitLevel(species, atk, def, sta, cpCap, cpmTable(ds));
  if (!mine) return null;

  const myProduct = productAt(species, atk, def, sta, mine.cpm);
  let better = 0;
  let total = 0;
  let bestProduct = myProduct;
  let best = { atk, def, sta, level: 1 + mine.index / 2, cp: mine.cp };

  forEachSpread(ds, species, cpCap, (a, d, s, fit, product) => {
    total++;
    if (betterThan(product, myProduct)) better++;
    if (betterThan(product, bestProduct)) {
      bestProduct = product;
      best = { atk: a, def: d, sta: s, level: 1 + fit.index / 2, cp: fit.cp };
    }
  });

  return {
    rank: better + 1,
    total,
    ratio: myProduct / bestProduct,
    level: 1 + mine.index / 2,
    cp: mine.cp,
    hp: computeHp(species, sta, mine.cpm),
    atkStat: (species.atk + atk) * mine.cpm,
    defStat: (species.def + def) * mine.cpm,
    best,
  };
}
