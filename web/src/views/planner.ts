import type { Dataset, Move, Species } from "../../../src/dataset/reader";
import { bestMovesets } from "../counters";
import { MAX_LEVEL, RAID_BOSS_CPM, nextBreakpoint, powerUpCost } from "../planner";
import { esc, table } from "../ui";

export interface PlannerView {
  ds: Dataset;
  species: Species;
  /** Current Counters boss, if any. */
  boss: Species | null;
  moveById: Map<string, Move>;
  /** Current level shown in the IV calculator. */
  fromLevel: number;
  /** Raid tier of the chosen boss; defaults to Tier 5 (0.79 boss CPM). */
  bossTier?: 1 | 3 | 5;
}

function dust(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Static planner card: cost to 40 and 50 from the level in the IV calculator,
 * plus the next fast-move hit breakpoint against the chosen boss. No handlers.
 */
export function plannerCard(v: PlannerView): string {
  const { ds, species, boss, moveById, fromLevel } = v;
  const tier: 1 | 3 | 5 = v.bossTier ?? 5;
  const head = `<div class="card-head">
      <span class="title">Power-up planner</span>
      <span class="chip soft">${esc(species.name)} · L${fromLevel}</span>
    </div>`;

  if (fromLevel >= MAX_LEVEL) {
    return `<div class="card">
    ${head}
    <p class="muted" style="margin-top:9px">Already level ${MAX_LEVEL}.</p>
  </div>`;
  }

  const targets = [40, MAX_LEVEL].filter((t) => t > fromLevel);
  const rows = targets.map((target) => {
    const cost = powerUpCost(fromLevel, target);
    return [
      `Level ${target}`,
      { html: dust(cost.stardust), cls: "num" },
      { html: dust(cost.candy), cls: "num" },
      { html: cost.xlCandy > 0 ? dust(cost.xlCandy) : "—", cls: "num" },
    ];
  });
  const costTable = table(
    [
      { label: "Target" },
      { label: "Stardust", cls: "num" },
      { label: "Candy", cls: "num" },
      { label: "Candy XL", cls: "num" },
    ],
    rows,
  );

  let breakpointLine = "";
  if (!boss) {
    breakpointLine = `<p class="muted" style="margin-top:9px">Pick a raid boss in Counters to see fast-move breakpoints.</p>`;
  } else {
    const best = bestMovesets(ds, species, moveById, 1)[0];
    if (!best) {
      breakpointLine = `<p class="muted" style="margin-top:9px">No PvE fast move to model against ${esc(boss.name)}.</p>`;
    } else {
      const bp = nextBreakpoint(species, best.fast, boss, ds, fromLevel, 15, tier);
      breakpointLine = bp
        ? `<p class="muted" style="margin-top:9px">Fast move <strong>${esc(best.fast.name)}</strong>
            vs ${esc(boss.name)}: next hit breakpoint at <strong>level ${bp.level}</strong>
            (${bp.damage} damage).</p>`
        : `<p class="muted" style="margin-top:9px">No further hit breakpoint for
            ${esc(best.fast.name)} vs ${esc(boss.name)} before level ${MAX_LEVEL}.</p>`;
    }
  }

  return `<div class="card">
    ${head}
    ${costTable}
    ${breakpointLine}
    <p class="muted" style="margin-top:8px">Normal cost, not lucky or shadow. Breakpoints use
      15 attack IV, best neutral moveset and a Tier ${tier} boss at ${RAID_BOSS_CPM[tier]} boss CPM, no weather or friends.</p>
  </div>`;
}
