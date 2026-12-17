import type { Species } from "./reader";

/**
 * CP and HP from base stats, IVs and a CP multiplier.
 *
 * Kept out of the UI layer on purpose: this is the one piece of game maths the
 * verifier can check against an independent source, so it must not depend on
 * the DOM or on anything the app does.
 */
export function computeCp(
  species: Species,
  ivAtk: number,
  ivDef: number,
  ivSta: number,
  cpm: number,
): number {
  const atk = species.atk + ivAtk;
  const def = species.def + ivDef;
  const sta = species.hp + ivSta;
  return Math.max(10, Math.floor((atk * Math.sqrt(def) * Math.sqrt(sta) * cpm * cpm) / 10));
}

export function computeHp(species: Species, ivSta: number, cpm: number): number {
  return Math.max(10, Math.floor((species.hp + ivSta) * cpm));
}
