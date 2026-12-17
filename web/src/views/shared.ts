import type { Species } from "../../../src/dataset/reader";
import type { AppApi, AppState, ViewContext } from "../state";
import { bestMovesets, type CounterRow } from "../counters";
import { esc, chip, chips, pct, fmtNum } from "../ui";
import { TYPES } from "../../../src/dataset/format";
import { computeCp } from "../../../src/dataset/cp";
import { teamBuildCost } from "../planner";
import { renderEvolutionChain } from "../evolution";

/** Best neutral-target moveset, the "what should I TM to?" answer. */
let movesetMemo: { index: number; html: string } | null = null;

export function movesetLine(ctx: ViewContext, species: Species): string {
  if (movesetMemo?.index === species.index) return movesetMemo.html;

  const best = bestMovesets(ctx.ds, species, ctx.moveById, 1)[0];
  const html = best
    ? `<p class="muted" style="margin-top:7px">Best PvE moveset:
    <strong>${esc(best.fast.name)}</strong> + <strong>${esc(best.charged.name)}</strong>
    · ${best.dps.toFixed(1)} DPS</p>`
    : "";
  movesetMemo = { index: species.index, html };
  return html;
}

export function speciesCard(ctx: ViewContext, species: Species, extra = ""): string {
  return `<div class="card">
    <div class="card-head">
      <div class="row"><span class="title">${esc(species.name)}</span>${chips(species)}</div>
      <span class="chip soft">#${species.dex}</span>
    </div>
    <p class="muted" style="margin-top:7px">
      ${species.atk} atk · ${species.def} def · ${species.hp} sta${extra}
    </p>
    ${movesetLine(ctx, species)}
    ${renderEvolutionChain(ctx.ds, species)}
  </div>`;
}

/** Where the entered IVs land, out of all 4,096 spreads. */
export function rankCard(state: AppState): string {
  const r = state.rank;
  if (!r) {
    return `<p class="empty">${
      state.rankNoFit
        ? "No spread of this Pokémon fits under this cap."
        : "Enter attack, defence and stamina to see where this Pokémon ranks among all 4,096 spreads."
    }</p>`;
  }
  const band = r.rank <= 100 ? "good" : r.rank <= 1000 ? "neutral" : "bad";
  return `<div class="card-head">
      <div class="row">
        <span class="rankbig">#${r.rank.toLocaleString()}</span>
        <span class="muted">of ${r.total.toLocaleString()}</span>
      </div>
      <div class="verdict ${band}">${pct(r.ratio)}<small>of max stats</small></div>
    </div>
    <p class="muted" style="margin-top:9px">Level ${r.level} · CP ${r.cp}
      · ${Math.round(r.atkStat)} atk / ${Math.round(r.defStat)} def / ${r.hp} HP</p>
    <p class="muted">Best possible: ${r.best.atk}/${r.best.def}/${r.best.sta} at level ${r.best.level}, CP ${r.best.cp}</p>`;
}

export function rankInput(state: AppState, key: "a" | "d" | "s", label: string): string {
  return `<label class="field"><span>${label}</span>
    <input id="rank-${key}" type="number" inputmode="numeric" min="0" max="15" step="1"
      value="${esc(state.rankIv[key])}" placeholder="0–15"></label>`;
}

export function picker(
  ctx: ViewContext,
  id: string,
  label: string,
  selected: number,
  placeholder: string,
): string {
  const sel = selected >= 0 ? ctx.speciesOf(selected) : null;
  return `
    <label class="field"><span>${esc(label)}</span>
      <input id="${id}" type="search" autocomplete="off" spellcheck="false"
             placeholder="${esc(placeholder)}" value="${sel ? esc(sel.name) : ""}">
    </label>
    <div class="results" id="${id}-results"></div>`;
}

export function bossContext(ctx: ViewContext, boss: Species): string {
  const weak: string[] = [];
  const resist: string[] = [];
  for (let t = 0; t < TYPES.length; t++) {
    const name = TYPES[t];
    if (!name) continue;
    const e = ctx.ds.effectivenessAgainst(t, boss);
    if (e > 1.001) weak.push(name);
    else if (e < 0.999) resist.push(name);
  }
  const list = (types: string[]): string =>
    types.map((t) => chip(t)).join("") || `<span class="muted">none</span>`;

  // Raid bosses are caught at level 20, or 25 when weather boosted. The spread
  // runs from the worst legitimate catch (10/10/10) to the best (15/15/15).
  const cpm20 = ctx.ds.cpm(20);
  const cpm25 = ctx.ds.cpm(25);
  const catchLo = computeCp(boss, 10, 10, 10, cpm20);
  const catchHi = computeCp(boss, 15, 15, 15, cpm20);
  const boostLo = computeCp(boss, 10, 10, 10, cpm25);
  const boostHi = computeCp(boss, 15, 15, 15, cpm25);
  return `<div class="card">
    <div class="card-head">
      <div class="row"><span class="title">${esc(boss.name)}</span>${chips(boss)}</div>
      <span class="chip soft">#${boss.dex}</span>
    </div>
    <p class="muted" style="margin-top:9px">Weak to</p>
    <div class="row">${list(weak)}</div>
    <p class="muted" style="margin-top:9px">Resists</p>
    <div class="row">${list(resist)}</div>
    <p class="muted" style="margin-top:11px">Raid catch CP
      <strong>${catchLo}–${catchHi}</strong> · weather boosted
      <strong>${boostLo}–${boostHi}</strong></p>
    ${renderEvolutionChain(ctx.ds, boss)}
  </div>`;
}

export function teamBar(ctx: ViewContext): string {
  const { state, ds } = ctx;
  const slots = state.team
    .map((i) => {
      const s = ctx.speciesOf(i);
      return `<span class="slot">${esc(s.name)}<button class="x" data-remove="${i}" aria-label="Remove ${esc(s.name)}">×</button></span>`;
    })
    .join("");
  const empty = 6 - state.team.length;
  const dashes = Array.from({ length: empty }, () => `<span class="slot empty-slot">+</span>`).join("");

  let summary = `<p class="muted">${state.team.length}/6 picked`;
  if (state.team.length > 0 && state.boss >= 0 && state.counters) {
    const byIndex = new Map(state.counters.map((r) => [r.species.index, r]));
    const members = state.team
      .map((i) => byIndex.get(i))
      .filter((r): r is CounterRow => Boolean(r));
    const total = members.reduce((a, r) => a + r.dps, 0);
    const weakLinks = members.filter((r) => {
      const boss = ctx.speciesOf(state.boss);
      let worst = 0;
      for (const bt of [boss.typeId1, boss.typeId2]) {
        if (bt >= 18) continue;
        const e =
          ds.typeEffectiveness(bt, r.species.typeId1) *
          ds.typeEffectiveness(bt, r.species.typeId2);
        if (e > worst) worst = e;
      }
      return worst >= 4;
    });
    summary +=
      members.length > 0
        ? ` · combined DPS ${fmtNum(total)}${weakLinks.length ? ` · ${weakLinks.length} take 4× damage` : ""}`
        : "";
  }
  if (state.team.length > 0) {
    // Building a raid team starts at the catch floor: level 20 raid catches.
    const cost = teamBuildCost(state.team.length, 20, 40);
    summary += ` · L20→40 cost ${fmtNum(cost.stardust)} dust, ${fmtNum(cost.candy)} candy`;
  }
  summary += `</p>`;

  return `<div class="team">
    <div class="team-slots">${slots}${dashes}</div>
    ${summary}
  </div>`;
}

/** Search results dropdown under a species input. */
export function showMatches(
  api: AppApi,
  inputId: string,
  query: string,
  onPick: (i: number) => void,
): void {
  const box = api.app.querySelector<HTMLDivElement>(`#${inputId}-results`);
  if (!box) return;
  const matches = api.search(query);
  box.innerHTML = matches
    .map(
      (m) =>
        `<button class="match" data-i="${m.i}">${esc(m.name)}<span class="muted">#${api.ctx().speciesOf(m.i).dex}</span></button>`,
    )
    .join("");
  for (const btn of box.querySelectorAll<HTMLButtonElement>("button.match")) {
    btn.addEventListener("click", () => onPick(Number(btn.dataset.i)));
  }
}

/** Wire a species search input: typing shows matches, Enter picks the first. */
export function bindPicker(api: AppApi, inputId: string, onPick: (i: number) => void): void {
  const input = api.app.querySelector<HTMLInputElement>(`#${inputId}`);
  if (!input) return;
  input.addEventListener("input", () => showMatches(api, inputId, input.value, onPick));
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    api.app.querySelector<HTMLButtonElement>(`#${inputId}-results button.match`)?.click();
  });
}
