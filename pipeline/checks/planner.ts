/**
 * Narrow check for the planner card.
 *
 *   bun pipeline/checks/planner.ts
 */
import type { Species } from "../../src/dataset/reader";
import { bestMovesets } from "../../web/src/counters";
import { loadDataset, moveMap } from "../fixture";
import {
  MAX_LEVEL,
  RAID_BOSS_CPM,
  fastBreakpoints,
  nextBreakpoint,
  powerUpCost,
  teamBuildCost,
  type PowerUpCost,
} from "../../web/src/planner";
import { plannerCard } from "../../web/src/views/planner";

const ds = loadDataset();

const failures: string[] = [];
let checks = 0;
function fail(msg: string): void {
  failures.push(msg);
}
function eq(actual: unknown, expected: unknown, where: string): void {
  checks++;
  if (actual !== expected) fail(`${where}: got ${String(actual)} want ${String(expected)}`);
}
function eqCost(actual: PowerUpCost, stardust: number, candy: number, xlCandy: number, where: string): void {
  eq(actual.stardust, stardust, `${where} stardust`);
  eq(actual.candy, candy, `${where} candy`);
  eq(actual.xlCandy, xlCandy, `${where} xlCandy`);
}
function throws(fn: () => unknown, where: string): void {
  checks++;
  try {
    fn();
  } catch {
    return;
  }
  fail(`${where}: expected a throw`);
}

// ---- cost table ----------------------------------------------------------
eq(MAX_LEVEL, 50, "MAX_LEVEL");
eq(RAID_BOSS_CPM[5], 0.79, "tier 5 boss CPM");
eq(RAID_BOSS_CPM[3], 0.73, "tier 3 boss CPM");
eq(RAID_BOSS_CPM[1], 0.5974, "tier 1 boss CPM");

eqCost(powerUpCost(20, 40), 225_000, 248, 0, "20->40");
eqCost(powerUpCost(40, 50), 250_000, 0, 296, "40->50");
eqCost(powerUpCost(1, 50), 520_000, 304, 296, "1->50");
eqCost(powerUpCost(20, 50), 475_000, 248, 296, "20->50");
eqCost(teamBuildCost(6, 20, 40), 1_350_000, 1_488, 0, "team 6 20->40");
eqCost(powerUpCost(40, 40.5), 10_000, 0, 10, "40->40.5");
eqCost(powerUpCost(39.5, 40), 10_000, 15, 0, "39.5->40");
eqCost(powerUpCost(20, 20.5), 2_500, 2, 0, "20->20.5");
eqCost(powerUpCost(30.5, 31), 5_000, 4, 0, "30.5->31");
// Level 31 -> 31.5 is the step whose row is labelled 31 in the published table.
eqCost(powerUpCost(31, 31.5), 6_000, 6, 0, "31->31.5");
eqCost(powerUpCost(1, 31), 130_000, 130, 0, "1->31 total");
eqCost(powerUpCost(1, 20), 45_000, 56, 0, "1->20");
eqCost(powerUpCost(20, 20), 0, 0, 0, "20->20");
eqCost(powerUpCost(40, 20), 0, 0, 0, "40->20");
eqCost(teamBuildCost(0, 20, 40), 0, 0, 0, "team 0");

// Every half-level step must cost something and totals must never decrease.
let prevDust = 0;
let prevCandy = 0;
let prevXl = 0;
for (let level = 1.5; level <= MAX_LEVEL; level += 0.5) {
  const c = powerUpCost(1, level);
  checks++;
  if (c.stardust < prevDust || c.candy < prevCandy || c.xlCandy < prevXl) {
    fail(`cost not monotonic at level ${level}`);
  }
  if (c.stardust <= prevDust) fail(`no stardust spent to reach level ${level}`);
  prevDust = c.stardust;
  prevCandy = c.candy;
  prevXl = c.xlCandy;
}
eqCost(powerUpCost(1, 50.0), 520_000, 304, 296, "full table end");

throws(() => powerUpCost(0, 40), "from 0");
throws(() => powerUpCost(20, 50.5), "to 50.5");
throws(() => powerUpCost(20.3, 40), "quarter level");
throws(() => powerUpCost(Number.NaN, 40), "NaN level");
throws(() => teamBuildCost(7, 20, 40), "team 7");
throws(() => teamBuildCost(-1, 20, 40), "team -1");
throws(() => teamBuildCost(1.5, 20, 40), "team 1.5");

// ---- breakpoints ---------------------------------------------------------
const byId = new Map<string, Species>();
for (let i = 0; i < ds.stats.speciesCount; i++) {
  const s = ds.speciesAt(i);
  byId.set(s.id, s);
}
const moveById = moveMap(ds);

const pairs: Array<[string, string]> = [
  ["mewtwo", "kyogre"],
  ["rayquaza", "kyogre"],
  ["groudon", "kyogre"],
  ["venusaur", "kyogre"],
];

let breakpointCount = 0;
for (const [attackerId, bossId] of pairs) {
  const attacker = byId.get(attackerId);
  const boss = byId.get(bossId);
  if (!attacker || !boss) {
    fail(`missing species ${attackerId} or ${bossId}`);
    continue;
  }
  const best = bestMovesets(ds, attacker, moveById, 1)[0];
  if (!best) {
    fail(`${attackerId}: no moveset`);
    continue;
  }
  const fast = best.fast;
  const got = fastBreakpoints(attacker, fast, boss, ds);
  breakpointCount += got.length;
  checks++;
  if (got.length === 0) fail(`${attackerId} vs ${bossId}: no breakpoints`);

  // Independent naive path: same published formula, written out again here.
  const stabb = fast.typeId === attacker.typeId1 || fast.typeId === attacker.typeId2 ? 1.2 : 1;
  const eff = ds.effectivenessAgainst(fast.typeId, boss);
  const def = (boss.def + 15) * 0.79;
  const want: Array<{ level: number; damage: number }> = [];
  let prior = -1;
  for (let level = 1; level <= 50; level += 0.5) {
    const atk = (attacker.atk + 15) * ds.cpm(level);
    const dmg = Math.floor(0.5 * fast.powerPve * (atk / def) * stabb * eff) + 1;
    if (level > 1 && dmg > prior) want.push({ level, damage: dmg });
    checks++;
    if (dmg < prior) fail(`${attackerId} vs ${bossId}: damage dropped at level ${level}`);
    prior = dmg;
  }
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail(`${attackerId} vs ${bossId}: breakpoints ${JSON.stringify(got)} != naive ${JSON.stringify(want)}`);
  }
  for (let i = 0; i < got.length; i++) {
    const cur = got[i];
    const prev = got[i - 1];
    if (!cur) continue;
    if (prev) {
      checks += 2;
      if (cur.level <= prev.level) fail(`${attackerId}: breakpoint levels not increasing`);
      if (cur.damage <= prev.damage) fail(`${attackerId}: breakpoint damage not increasing`);
    }
  }

  // nextBreakpoint must be the first point strictly above afterLevel.
  for (const after of [20, 35.5, 40]) {
    const next = nextBreakpoint(attacker, fast, boss, ds, after);
    const expected = got.find((p) => p.level > after) ?? null;
    checks++;
    if (JSON.stringify(next) !== JSON.stringify(expected)) {
      fail(`${attackerId} nextBreakpoint(${after}): ${JSON.stringify(next)} != ${JSON.stringify(expected)}`);
    }
  }
  eq(nextBreakpoint(attacker, fast, boss, ds, 50), null, `${attackerId} nextBreakpoint(50)`);

  // Tier changes the boss defence, so results must be finite and tier 1 gives
  // more damage than tier 5 for the same attacker and move.
  const weakBoss = fastBreakpoints(attacker, fast, boss, ds, 15, 1);
  checks++;
  if (weakBoss.length === 0) fail(`${attackerId}: tier 1 has no breakpoints`);
  const last = (list: Array<{ damage: number }>): number => list[list.length - 1]?.damage ?? 0;
  checks++;
  if (last(weakBoss) <= last(got)) fail(`${attackerId}: tier 1 should hit harder than tier 5`);
  throws(() => fastBreakpoints(attacker, fast, boss, ds, 16), "ivAtk 16");
  throws(() => nextBreakpoint(attacker, fast, boss, ds, 20.3), "nextBreakpoint quarter level");
}

// ---- plannerCard ---------------------------------------------------------
const species = byId.get("mewtwo");
const boss = byId.get("kyogre");
if (!species || !boss) {
  fail("mewtwo/kyogre missing for card checks");
} else {
  const noBoss = plannerCard({ ds, species, boss: null, moveById, fromLevel: 20 });
  checks += 4;
  if (!noBoss.includes("Power-up planner")) fail("card: missing title (boss null)");
  if (!noBoss.includes("225,000")) fail("card: missing 20->40 stardust");
  if (!noBoss.includes("475,000")) fail("card: missing 20->50 stardust");
  if (!noBoss.includes("Mewtwo")) fail("card: missing species name");

  const withBoss = plannerCard({ ds, species, boss, moveById, fromLevel: 20 });
  checks += 3;
  if (!withBoss.includes("Power-up planner")) fail("card: missing title (with boss)");
  if (!withBoss.includes("breakpoint")) fail("card: missing breakpoint line with boss");
  if (!withBoss.includes("Kyogre")) fail("card: missing boss name");

  // Untrusted names must be escaped in every spot they appear.
  const evilSpecies: Species = { ...species, name: `<img src=x onerror=alert(1)>` };
  const evilBoss: Species = { ...boss, name: `Kyogre <script>` };
  const evil = plannerCard({ ds, species: evilSpecies, boss: evilBoss, moveById, fromLevel: 20 });
  checks += 3;
  if (evil.includes("<img")) fail("card: species name not escaped");
  if (evil.includes("<script>")) fail("card: boss name not escaped");
  if (!evil.includes("&lt;img")) fail("card: escaped species name missing");

  const maxed = plannerCard({ ds, species, boss, moveById, fromLevel: 50 });
  checks++;
  if (!maxed.includes("Already level 50")) fail("card: fromLevel 50 text missing");

  const late = plannerCard({ ds, species, boss: null, moveById, fromLevel: 45 });
  checks += 2;
  if (late.includes("Level 40")) fail("card: offered level 40 when fromLevel is 45");
  if (!late.includes("Level 50")) fail("card: missing level 50 when fromLevel is 45");
}

console.log(
  `planner: ${checks} checks, ${breakpointCount} breakpoints across ${pairs.length} pairs` +
    (failures.length ? `, ${failures.length} failed` : ", OK"),
);
if (failures.length > 0) {
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
