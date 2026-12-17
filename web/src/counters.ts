import type { Dataset, Move, Species } from "../../src/dataset/reader";

export interface CounterRow {
  species: Species;
  fast: Move;
  charged: Move;
  /** Modelled damage per second at level 40, 15/15/15, against this boss. */
  dps: number;
  /**
   * dps x bulk, indexed to the best attacker in this ranking (100). Bulk is a
   * time-alive proxy (attacker stamina / worst-case incoming boss DPS), not a
   * measured time-alive, so an absolute value would be a fake unit.
   */
  power: number;
}

export interface MovesetRow {
  fast: Move;
  charged: Move;
  /** Modelled DPS against a representative boss (see REFERENCE_BOSS_DEF). */
  dps: number;
}

const LEVEL_FOR_RANKING = 40;
const STAB = 1.2;

/**
 * Base defence of a stand-in defender for moveset comparisons, where no boss is
 * chosen. It only sets the absolute scale — the divisor is common to every
 * candidate, so the ordering is unaffected.
 */
const REFERENCE_BOSS_DEF = 200;

/**
 * Same-type attack bonus. Omitting it was a real accuracy gap: without STAB a
 * species' own-type move looks no better than an off-type one of equal power,
 * which is wrong for every ranked attacker.
 */
function stab(move: Move, species: Species): number {
  return move.typeId === species.typeId1 || move.typeId === species.typeId2 ? STAB : 1;
}

/**
 * Damage per second of one fast/charged cycle, using the game's own shape:
 *
 *   damage = 0.5 x power x (attacker atk / defender def) x STAB x effectiveness
 *
 * The defence term is what makes DPS boss-dependent, which is why a low-defence
 * boss really does take more damage from the same attacker. The +1 flat damage
 * and the per-hit floor are dropped: they are noise next to a cycle average.
 *
 * Still an approximation, not a simulation: a cycle is `n` fast moves (enough to
 * pay for one charged move) then the charged move, timed by the PvE durations
 * from the game master. Dodging, shields, energy overflow and fainting are not
 * modelled.
 */
function cycleDps(
  fast: Move,
  charged: Move,
  atkStat: number,
  defStat: number,
  effFast: number,
  effCharged: number,
): number | null {
  if (!fast.hasPve || fast.durationMsPve <= 0) return null;
  if (!charged.hasPve || charged.durationMsPve <= 0) return null;
  if (defStat <= 0) return null;

  const fastSec = fast.durationMsPve / 1000;
  // Some legacy fast moves gain no energy, which makes the charged move
  // unreachable — skip rather than divide by zero.
  const gainPerSec = fast.energyPve > 0 ? fast.energyPve / fastSec : 0;
  if (gainPerSec <= 0) return null;

  const cost = Math.abs(charged.energyPve);
  if (cost <= 0) return null;

  const chargedSec = charged.durationMsPve / 1000;
  const fastCount = Math.max(1, Math.ceil(cost / Math.max(gainPerSec * fastSec, 0.1)));
  const cycleSec = fastCount * fastSec + chargedSec;
  const cycleDamage = fastCount * fast.powerPve * effFast + charged.powerPve * effCharged;
  return (cycleDamage / cycleSec) * 0.5 * (atkStat / defStat);
}

/**
 * Worst-case damage the boss deals back, per second, to one attacker.
 *
 * A raid boss picks a real fast/charged pair from its own moveset, so a boss
 * with Blizzard really does punish a dragon/flying attacker more than one with
 * only Water moves. Every legal boss pair is measured with the same cycle
 * formula, using the boss as attacker against the attacker's defence stat, and
 * the hardest-hitting pair wins. This is the "worst case" the attacker must
 * live through, not an average over the boss's moves.
 *
 * Returns 0 when the boss has no legal PvE moveset (for example a species with
 * only PvP-tuned moves); callers fall back to type effectiveness alone.
 */
export function incomingDps(
  ds: Dataset,
  boss: Species,
  attacker: Species,
  moveById: Map<string, Move>,
): number {
  const cpm = ds.cpm(LEVEL_FOR_RANKING);
  const bossAtkStat = (boss.atk + 15) * cpm;
  const attackerDefStat = (attacker.def + 15) * cpm;
  let worst = 0;

  for (const fastId of boss.fastMoves) {
    const fast = moveById.get(fastId);
    if (!fast) continue;
    const fastEff = ds.effectivenessAgainst(fast.typeId, attacker) * stab(fast, boss);
    for (const chargedId of boss.chargedMoves) {
      const charged = moveById.get(chargedId);
      if (!charged) continue;
      const chargedEff =
        ds.effectivenessAgainst(charged.typeId, attacker) * stab(charged, boss);
      const dps = cycleDps(
        fast,
        charged,
        bossAtkStat,
        attackerDefStat,
        fastEff,
        chargedEff,
      );
      if (dps !== null && dps > worst) worst = dps;
    }
  }

  return worst;
}

/** The pre-moveset bulk proxy: only the boss's types matter. Used as a fallback. */
function typeBulk(
  ds: Dataset,
  boss: Species,
  species: Species,
  defStat: number,
  staStat: number,
): number {
  let incoming = 0;
  for (const bossType of [boss.typeId1, boss.typeId2]) {
    if (bossType >= 18) continue;
    const e =
      ds.typeEffectiveness(bossType, species.typeId1) *
      ds.typeEffectiveness(bossType, species.typeId2);
    if (e > incoming) incoming = e;
  }
  return (defStat * staStat) / Math.max(incoming || 1, 0.1);
}

/**
 * Ranks attackers against one boss.
 *
 * Ordering is by Power. Bulk uses the boss's own moves, so an attacker that is
 * weak to the boss's ice moves drops below a tank even when both share the same
 * typing matchup against the boss. If the boss has no usable PvE moveset, bulk
 * falls back to the boss's types so no boss breaks the ranking. Absolute numbers
 * are comparable within one ranking.
 */
export function rankCounters(
  ds: Dataset,
  boss: Species,
  moveById: Map<string, Move>,
  limit = 12,
): CounterRow[] {
  const cpm = ds.cpm(LEVEL_FOR_RANKING);
  const bossDefStat = (boss.def + 15) * cpm;
  const rows: CounterRow[] = [];
  const n = ds.stats.speciesCount;

  for (let i = 0; i < n; i++) {
    if (i === boss.index) continue;
    const species = ds.speciesAt(i);
    if (!species.released) continue;

    const atkStat = (species.atk + 15) * cpm;
    const defStat = (species.def + 15) * cpm;
    const staStat = (species.hp + 15) * cpm;

    // How hard the boss's actual moves hit this attacker back. Fall back to
    // typing alone when the boss has no legal PvE moveset. `staStat / incoming`
    // is the time-alive proxy (HP divided by incoming DPS); defence is already
    // inside incoming, so multiplying by defStat again would count it twice.
    const incoming = incomingDps(ds, boss, species, moveById);
    const bulk =
      incoming > 0 ? staStat / incoming : typeBulk(ds, boss, species, defStat, staStat);

    let best: CounterRow | null = null;
    for (const fastId of species.fastMoves) {
      const fast = moveById.get(fastId);
      if (!fast) continue;
      const fastEff = ds.effectivenessAgainst(fast.typeId, boss) * stab(fast, species);

      for (const chargedId of species.chargedMoves) {
        const charged = moveById.get(chargedId);
        if (!charged) continue;
        const chargedEff =
          ds.effectivenessAgainst(charged.typeId, boss) * stab(charged, species);
        const dps = cycleDps(fast, charged, atkStat, bossDefStat, fastEff, chargedEff);
        if (dps === null) continue;

        const power = dps * bulk;
        if (!best || power > best.power) best = { species, fast, charged, dps, power };
      }
    }

    if (best) rows.push(best);
  }

  rows.sort((a, b) => b.power - a.power);
  const top = rows[0]?.power ?? 0;
  return rows
    .slice(0, limit)
    .map((r) => ({ ...r, power: top > 0 ? (r.power / top) * 100 : 0 }));
}

/**
 * Best fast/charged pairs for one species against a representative defender, so
 * the usual "what should I TM to?" question has an answer offline. Boss-specific
 * rankings stay the job of `rankCounters`.
 */
export function bestMovesets(
  ds: Dataset,
  species: Species,
  moveById: Map<string, Move>,
  take = 3,
): MovesetRow[] {
  const cpm = ds.cpm(LEVEL_FOR_RANKING);
  const atkStat = (species.atk + 15) * cpm;
  const defStat = (REFERENCE_BOSS_DEF + 15) * cpm;
  const rows: MovesetRow[] = [];

  for (const fastId of species.fastMoves) {
    const fast = moveById.get(fastId);
    if (!fast) continue;
    for (const chargedId of species.chargedMoves) {
      const charged = moveById.get(chargedId);
      if (!charged) continue;
      const dps = cycleDps(
        fast,
        charged,
        atkStat,
        defStat,
        stab(fast, species),
        stab(charged, species),
      );
      if (dps !== null) rows.push({ fast, charged, dps });
    }
  }

  rows.sort((a, b) => b.dps - a.dps);
  return rows.slice(0, take);
}
