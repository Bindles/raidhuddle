import type { Dataset } from "../../../src/dataset/reader";
import type { AppApi, ViewContext } from "../state";
import { picker, bossContext, teamBar, bindPicker } from "./shared";
import { table, esc } from "../ui";
import { TEAM_SIZE } from "../team";
import { rankCounters } from "../counters";

/** One boss at a time: a full ranking is ~2,000 rows, and this app stays small. */
let counterMemo: { ds: Dataset; boss: number; rows: ReturnType<typeof rankCounters> } | null = null;

export function renderCounters(ctx: ViewContext): string {
  const { state } = ctx;
  const boss = state.boss >= 0 ? ctx.speciesOf(state.boss) : null;
  const pick = picker(ctx, "boss-species", "Raid boss", state.boss, "e.g. Kyogre");

  if (!boss) {
    return `<section>${pick}<p class="empty">Pick a boss to rank attackers.</p>${teamBar(ctx)}</section>`;
  }

  const rows = (state.counters ?? []).slice(0, 12);
  const grid =
    rows.length === 0
      ? `<p class="empty">Computing…</p>`
      : `${table(
          [
            { label: "#" },
            { label: "Attacker" },
            { label: "DPS", cls: "num" },
            { label: "Power", cls: "num" },
            { label: "" },
          ],
          rows.map((r, i) => [
            { html: String(i + 1), cls: `rank ${i === 0 ? "top" : ""}` },
            `<div class="who">
                   <span>${esc(r.species.name)}</span>
                   <span class="mv">${esc(r.fast.name)} · ${esc(r.charged.name)}</span>
                 </div>`,
            { html: r.dps.toFixed(1), cls: "num" },
            { html: r.power.toFixed(1), cls: "num" },
            `<button class="ghost" data-add="${r.species.index}"
                   aria-label="Add ${esc(r.species.name)} to team">+</button>`,
          ]),
        )}
         <p class="muted">Modelled at level 40, 15/15/15 with PvE move stats. DPS
           uses the game's 0.5 × atk / def term. Bulk uses the boss's
           hardest-hitting fast and charged moves. Power is DPS × bulk, indexed
           so the best attacker reads 100.</p>`;

  return `<section>
    ${pick}
    ${bossContext(ctx, boss)}
    ${grid}
    ${teamBar(ctx)}
  </section>`;
}

/** Rank every attacker against the current boss, then render. Memo is per dataset + boss. */
export function computeCounters(api: AppApi): void {
  const { ds, state, speciesOf, moveById } = api.ctx();
  if (state.boss < 0) return;
  // The full ranking, not just the visible twelve: the team bar needs to look
  // up members that sit outside the top of the list.
  if (counterMemo?.ds !== ds || counterMemo.boss !== state.boss) {
    counterMemo = {
      ds,
      boss: state.boss,
      rows: rankCounters(ds, speciesOf(state.boss), moveById, 2000),
    };
  }
  state.counters = counterMemo.rows;
  api.render();
}

/** Event listeners for the boss picker and the raid team slots. */
export function wireCounters(api: AppApi): void {
  const { app } = api;
  const state = api.ctx().state;

  const pickBoss = (i: number): void => {
    const { ds } = api.ctx();
    if (!Number.isInteger(i) || i < 0 || i >= ds.stats.speciesCount) return;
    state.boss = i;
    state.bossTier = 5;
    state.counters = null;
    api.render();
    computeCounters(api);
  };

  bindPicker(api, "boss-species", pickBoss);
  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-evo-pick]")) {
    btn.addEventListener("click", () => pickBoss(Number(btn.dataset.evoPick)));
  }

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-add]")) {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.add);
      if (state.team.includes(idx) || state.team.length >= TEAM_SIZE) return;
      state.team = [...state.team, idx];
      api.saveTeam();
      api.render();
    });
  }

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-remove]")) {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.remove);
      state.team = state.team.filter((i) => i !== idx);
      api.saveTeam();
      api.render();
    });
  }
}
