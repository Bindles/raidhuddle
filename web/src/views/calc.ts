import type { AppApi, ViewContext } from "../state";
import {
  picker,
  speciesCard,
  rankCard,
  rankInput,
  bindPicker,
} from "./shared";
import { table, esc, pct } from "../ui";
import { maxCpAt, maxHpAt, solveIv } from "../iv";
import { bestSpreads, rankSpread } from "../pvp";
import { plannerCard } from "./planner";

export function renderCalc(ctx: ViewContext): string {
  const { ds, state } = ctx;
  const species = state.calcSpecies >= 0 ? ctx.speciesOf(state.calcSpecies) : null;
  const seg = `<div class="seg" role="tablist">
    <button data-iv="calc" class="${state.ivTab === "calc" ? "on" : ""}" aria-pressed="${state.ivTab === "calc"}">Calculator</button>
    <button data-iv="pvp" class="${state.ivTab === "pvp" ? "on" : ""}" aria-pressed="${state.ivTab === "pvp"}">League ranks</button>
  </div>`;

  const pick = picker(ctx, "calc-species", "Species", state.calcSpecies, "e.g. Venusaur");

  if (state.ivTab === "pvp") {
    const spreads = state.spreads;
    const body =
      spreads === null
        ? ""
        : `${table(
            [{ label: "#" }, { label: "IV" }, { label: "Level" }, { label: "CP" }, { label: "Stat %" }],
            spreads.map((s) => [
              { html: String(s.rank), cls: `rank ${s.rank === 1 ? "top" : ""}` },
              { html: `${s.atk}/${s.def}/${s.sta}`, cls: "num" },
              { html: String(s.level), cls: "num" },
              { html: String(s.cp), cls: "num" },
              { html: pct(s.ratio), cls: `num ${s.ratio > 0.999 ? "perfect" : ""}` },
            ]),
          )}
           <p class="muted">Ranked by stat product at the highest level under the cap.
             ${state.pvpCap >= 2500 ? "Ultra League" : "Great League"} · cap ${state.pvpCap}.</p>`;

    const checker = species
      ? `<div class="card">
           <div class="card-head"><span class="title">Your IVs</span>
             <span class="chip soft">${state.pvpCap >= 2500 ? "Ultra" : "Great"} league</span></div>
           <div class="grid-2" style="margin-top:10px">
             ${rankInput(state, "a", "Attack")}${rankInput(state, "d", "Defence")}${rankInput(state, "s", "Stamina")}
           </div>
           <div id="rank-result" style="margin-top:11px">${rankCard(state)}</div>
         </div>`
      : "";

    return `<section>
      ${seg}
      <div class="seg">
        <button data-cap="1500" class="${state.pvpCap === 1500 ? "on" : ""}">Great 1500</button>
        <button data-cap="2500" class="${state.pvpCap === 2500 ? "on" : ""}">Ultra 2500</button>
      </div>
      ${pick}
      ${species ? speciesCard(ctx, species) : ""}
      ${checker}
      ${species ? body : `<p class="empty">Pick a species to rank its IVs and see its best league spreads.</p>`}
    </section>`;
  }

  const levels: string[] = [];
  for (let l = 1; l <= (ds?.maxLevel ?? 40); l += 0.5) {
    levels.push(`<option value="${l}"${l === state.level ? " selected" : ""}>${l}</option>`);
  }

  let rows = "";
  if (state.results !== null) {
    rows =
      state.results.length === 0
        ? `<p class="empty">No IV combination matches that CP and HP at level ${state.level}.</p>`
        : `${table(
            [{ label: "ATK" }, { label: "DEF" }, { label: "STA" }, { label: "IV" }],
            state.results.map((r) => [
              { html: String(r.atk), cls: "num" },
              { html: String(r.def), cls: "num" },
              { html: String(r.sta), cls: "num" },
              { html: pct(r.pct), cls: `num ${r.pct >= 0.977 ? "perfect" : ""}` },
            ]),
          )}
           <p class="muted">${state.results.length} combination${state.results.length === 1 ? "" : "s"} ·
             level ${state.level} · CP ${state.results[0]?.cp ?? 0} · HP ${state.results[0]?.hp ?? 0}</p>`;
  }

  return `<section>
    ${seg}
    ${pick}
    ${species ? speciesCard(
      ctx,
      species,
      ` · max CP at ${state.level}: <strong>${maxCpAt(ds, species, state.level)}</strong>` +
        ` · max HP: <strong>${maxHpAt(ds, species, state.level)}</strong>`,
    ) : ""}
    ${species ? plannerCard({
      ds,
      species,
      boss: state.boss >= 0 && state.boss < ds.stats.speciesCount ? ctx.speciesOf(state.boss) : null,
      moveById: ctx.moveById,
      fromLevel: state.level,
      bossTier: state.bossTier,
    }) : ""}
    <div class="grid-2">
      <label class="field"><span>Level</span><select id="calc-level">${levels.join("")}</select></label>
      <label class="field"><span>CP</span>
        <input id="calc-cp" type="number" inputmode="numeric" min="10" max="9999" value="${esc(state.cp)}" placeholder="1130">
      </label>
      <label class="field"><span>HP</span>
        <input id="calc-hp" type="number" inputmode="numeric" min="10" max="999" value="${esc(state.hp)}" placeholder="113">
      </label>
    </div>
    <button id="calc-go" class="primary">Find IVs</button>
    ${rows}
  </section>`;
}

/** Update the IV rank block in place so typing never loses focus. */
function updateRank(api: AppApi): void {
  const box = api.app.querySelector<HTMLDivElement>("#rank-result");
  if (!box) return;
  const { ds, state, speciesOf } = api.ctx();
  if (state.calcSpecies < 0) {
    state.rank = null;
    box.innerHTML = rankCard(state);
    return;
  }

  const parse = (raw: string): number | null => {
    if (raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 15 ? n : null;
  };
  const a = parse(state.rankIv.a);
  const d = parse(state.rankIv.d);
  const s = parse(state.rankIv.s);

  if (a !== null && d !== null && s !== null) {
    state.rank = rankSpread(ds, speciesOf(state.calcSpecies), state.pvpCap, a, d, s);
    state.rankNoFit = state.rank === null;
  } else {
    state.rank = null;
    state.rankNoFit = false;
  }
  box.innerHTML = rankCard(state);
}

/** Best league spreads for the picked species, then render. */
function computeSpreads(api: AppApi): void {
  const { ds, state, speciesOf } = api.ctx();
  if (state.calcSpecies < 0) return;
  state.spreads = bestSpreads(ds, speciesOf(state.calcSpecies), state.pvpCap, 5);
  api.render();
}

/** Event listeners for the IV calculator and league-rank markup. */
export function wireCalc(api: AppApi): void {
  const { app } = api;
  const state = api.ctx().state;

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-iv]")) {
    btn.addEventListener("click", () => {
      state.ivTab = btn.dataset.iv === "pvp" ? "pvp" : "calc";
      if (state.ivTab === "pvp" && state.calcSpecies >= 0 && state.spreads === null) {
        computeSpreads(api);
      }
      api.render();
    });
  }

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-cap]")) {
    btn.addEventListener("click", () => {
      const cap = Number(btn.dataset.cap);
      if (cap === state.pvpCap) return;
      state.pvpCap = cap;
      state.spreads = null;
      state.rank = null;
      api.render();
      computeSpreads(api);
    });
  }

  // Rank inputs update in place: a full re-render would replace the input the
  // user is typing into and drop focus on every keystroke.
  for (const key of ["a", "d", "s"] as const) {
    const el = app.querySelector<HTMLInputElement>(`#rank-${key}`);
    if (!el) continue;
    el.addEventListener("input", () => {
      state.rankIv[key] = el.value;
      updateRank(api);
    });
  }
  updateRank(api);

  const pickSpecies = (i: number): void => {
    const { ds } = api.ctx();
    if (!Number.isInteger(i) || i < 0 || i >= ds.stats.speciesCount) return;
    state.calcSpecies = i;
    state.results = null;
    state.spreads = null;
    state.rank = null;
    state.rankNoFit = false;
    api.render();
    if (state.ivTab === "pvp") computeSpreads(api);
  };

  bindPicker(api, "calc-species", pickSpecies);
  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-evo-pick]")) {
    btn.addEventListener("click", () => pickSpecies(Number(btn.dataset.evoPick)));
  }

  const level = app.querySelector<HTMLSelectElement>("#calc-level");
  if (level) {
    level.addEventListener("change", () => {
      state.level = Number(level.value);
      state.results = null;
      api.render();
    });
  }

  const cp = app.querySelector<HTMLInputElement>("#calc-cp");
  if (cp) cp.addEventListener("input", () => (state.cp = cp.value));
  const hp = app.querySelector<HTMLInputElement>("#calc-hp");
  if (hp) hp.addEventListener("input", () => (state.hp = hp.value));

  app.querySelector("#calc-go")?.addEventListener("click", () => {
    if (state.calcSpecies < 0) return;
    const { ds, speciesOf } = api.ctx();
    const targetCp = Number(state.cp);
    const targetHp = Number(state.hp);
    state.results =
      !Number.isFinite(targetCp) || !Number.isFinite(targetHp) || targetCp < 10 || targetHp < 10
        ? []
        : solveIv(ds, speciesOf(state.calcSpecies), state.level, targetCp, targetHp);
    api.render();
  });
}
