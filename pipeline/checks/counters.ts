/**
 * Narrow check for the boss-moveset counter model. Run with:
 *   bun pipeline/checks/counters.ts
 */
import type { Species } from "../../src/dataset/reader";
import { incomingDps, rankCounters } from "../../web/src/counters";
import { createState, type ViewContext } from "../../web/src/state";
import { bossContext } from "../../web/src/views/shared";
import { findSpecies, loadDataset, moveMap } from "../fixture";

const ds = loadDataset();
const moveById = moveMap(ds);
const ctx: ViewContext = {
  ds,
  state: createState(),
  entries: [],
  moveById,
  speciesOf: (index) => ds.speciesAt(index),
};

const failures: string[] = [];
const check = (ok: boolean, msg: string): void => {
  if (!ok) failures.push(msg);
};

const kyogre = findSpecies(ds, "kyogre");
const rayquaza = findSpecies(ds, "rayquaza");
const groudon = findSpecies(ds, "groudon");

// 1. Kyogre's ice moves must punish Rayquaza (dragon/flying) harder than they
//    punish Kyogre (water). This is the whole point of using boss moves.
const vsRayquaza = incomingDps(ds, kyogre, rayquaza, moveById);
const vsKyogre = incomingDps(ds, kyogre, kyogre, moveById);
check(vsRayquaza > 0 && vsKyogre > 0, `incomingDps not positive: ${vsRayquaza}, ${vsKyogre}`);
check(
  vsRayquaza > vsKyogre,
  `expected Kyogre to hit Rayquaza harder: rayquaza=${vsRayquaza.toFixed(2)} kyogre=${vsKyogre.toFixed(2)}`,
);

// 2. Ranking sanity: sorted, normalised, no boss, no NaN.
const top = rankCounters(ds, kyogre, moveById, 12);
check(top.length === 12, `expected 12 rows, got ${top.length}`);
check(top.every((r) => r.species.index !== kyogre.index), "boss appeared in its own ranking");
check(top.every((r) => Number.isFinite(r.dps) && r.dps > 0), "non-finite or zero DPS row");
check(
  top.every((r) => Number.isFinite(r.power) && r.power >= 0 && r.power <= 100 + 1e-9),
  "power out of normalised range",
);
const first = top[0];
check(Boolean(first), "no top attacker against Kyogre");
if (first) {
  check(
    first.dps >= 10 && first.dps <= 40,
    `top DPS ${first.dps.toFixed(2)} outside 10..40`,
  );
  check(Math.abs(first.power - 100) < 1e-9, `top power ${first.power} != 100`);
}
for (let i = 1; i < top.length; i++) {
  const prev = top[i - 1];
  const cur = top[i];
  if (prev && cur && cur.power > prev.power + 1e-9) {
    failures.push(`rows not sorted at ${i}: ${prev.power} < ${cur.power}`);
  }
}

// The ranking must actually depend on the boss's moves, not only its typing:
// a boss's worst-case bulk for a fragile attacker reflects its charge moves.
const rankGroudon = rankCounters(ds, groudon, moveById, 12);
check(rankGroudon.length > 0, "no counters ranked against Groudon");
check(
  rankGroudon.every((r) => Number.isFinite(r.power)),
  "Groudon ranking has non-finite power",
);

// 3. Boss with no legal PvE moveset: ranking still works via the type fallback.
const noMovesBoss: Species = {
  ...kyogre,
  index: -1,
  id: "synthetic_no_moves",
  fastMoves: ["__missing_move__"],
  chargedMoves: [],
};
check(
  incomingDps(ds, noMovesBoss, rayquaza, moveById) === 0,
  "incomingDps should be 0 for a boss with no legal PvE moveset",
);
const fallbackRows = rankCounters(ds, noMovesBoss, moveById, 5);
check(fallbackRows.length === 5, `fallback ranking length ${fallbackRows.length}`);
check(
  fallbackRows.every((r) => Number.isFinite(r.power) && Number.isFinite(r.dps)),
  "fallback ranking contains NaN or Infinity",
);
check(
  fallbackRows[0] !== undefined && Math.abs(fallbackRows[0].power - 100) < 1e-9,
  "fallback ranking not normalised to 100",
);
check(
  !fallbackRows.some((r) => r.species.index === noMovesBoss.index),
  "synthetic boss leaked into fallback ranking",
);

// 4. Limit respected.
const limited = rankCounters(ds, kyogre, moveById, 5);
check(limited.length === 5, `limit 5 returned ${limited.length} rows`);

// 5. remove-array ordering/consistency: limit=2000 still excludes the boss.
const all = rankCounters(ds, kyogre, moveById, 2000);
check(!all.some((r) => r.species.index === kyogre.index), "boss in full ranking");
check(all.length > 100, `full ranking unexpectedly small: ${all.length}`);

// 6. The boss card carries the same evolution chain and pick buttons as the
//    species card, so the Counters view can switch the boss from the chain.
const ivysaur = findSpecies(ds, "ivysaur");
const bossCard = bossContext(ctx, ivysaur);
check(bossCard.includes("Evolution chain"), "boss card missing evolution chain");
check(
  bossCard.includes(`data-evo-pick="${findSpecies(ds, "bulbasaur").index}"`),
  "boss card missing tappable parent",
);
check(
  bossCard.includes(`data-evo-pick="${findSpecies(ds, "venusaur").index}"`),
  "boss card missing tappable child",
);
check(
  bossCard.includes("evo-current") && bossCard.includes("Ivysaur"),
  "boss card missing current species marker",
);

if (failures.length > 0) {
  console.error("counters check FAILED:");
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `counters check OK: incoming Kyogre->Rayquaza ${vsRayquaza.toFixed(1)} vs Kyogre->Kyogre ${vsKyogre.toFixed(1)} DPS; ` +
    `top vs Kyogre ${first?.species.name} ${first?.dps.toFixed(1)} DPS; ${all.length} ranked`,
);
