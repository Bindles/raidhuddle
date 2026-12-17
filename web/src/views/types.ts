import type { AppApi, ViewContext } from "../state";
import { TYPES } from "../../../src/dataset/format";
import { chip, colour, esc, mult } from "../ui";

export function renderTypes(ctx: ViewContext): string {
  const { ds: d, state } = ctx;

  const atkName = TYPES[state.atkType] ?? "normal";
  const d1 = TYPES[state.defType1] ?? "normal";
  const d2 = state.defType2 >= 0 ? (TYPES[state.defType2] ?? null) : null;

  const total =
    d.typeEffectiveness(state.atkType, state.defType1) *
    (state.defType2 >= 0 ? d.typeEffectiveness(state.atkType, state.defType2) : 1);
  const cls = total > 1.001 ? "good" : total < 0.999 ? "bad" : "neutral";

  const strong = TYPES.filter((_, i) => d.typeEffectiveness(state.atkType, i) > 1.001);
  const weak = TYPES.filter((_, i) => d.typeEffectiveness(state.atkType, i) < 0.999);

  const active = state.defSlot === 1 ? state.defType1 : state.defType2;
  const btn = (t: string, i: number, attr: string, on: boolean): string =>
    `<button class="type-btn ${on ? "on" : ""}" ${attr}="${i}" style="--c:${colour(t)}">${esc(t)}</button>`;

  return `<section>
    <div class="card">
      <div class="card-head">
        <div class="row">${chip(atkName)}<span class="muted">vs</span>${d2 ? chip(d1) + chip(d2) : chip(d1)}</div>
        <div class="verdict ${cls}">${mult(total)}<small>damage</small></div>
      </div>
    </div>

    <div class="field"><span>Attacking type</span></div>
    <div class="type-grid">${TYPES.map((t, i) => btn(t, i, "data-atk", i === state.atkType)).join("")}</div>

    <div class="card-head">
      <span class="field" style="margin:0"><span>Defending type</span></span>
      <div class="seg">
        <button data-slot="1" class="${state.defSlot === 1 ? "on" : ""}">Primary</button>
        <button data-slot="2" class="${state.defSlot === 2 ? "on" : ""}">Second</button>
        <button data-clear="1">Clear</button>
      </div>
    </div>
    <div class="type-grid">${TYPES.map((t, i) => btn(t, i, "data-def", i === active)).join("")}</div>

    <div class="card">
      <p class="muted">${esc(atkName)} is super effective against</p>
      <div class="row" style="margin-top:7px">${strong.map(chip).join("") || '<span class="muted">nothing</span>'}</div>
      <p class="muted" style="margin-top:11px">${esc(atkName)} is not very effective against</p>
      <div class="row" style="margin-top:7px">${weak.map(chip).join("") || '<span class="muted">nothing</span>'}</div>
    </div>
  </section>`;
}

/** Event listeners for the type effectiveness picker. */
export function wireTypes(api: AppApi): void {
  const { app } = api;
  const state = api.ctx().state;

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-atk]")) {
    btn.addEventListener("click", () => {
      state.atkType = Number(btn.dataset.atk);
      api.render();
    });
  }

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-slot]")) {
    btn.addEventListener("click", () => {
      state.defSlot = btn.dataset.slot === "2" ? 2 : 1;
      api.render();
    });
  }

  app.querySelector<HTMLButtonElement>("[data-clear]")?.addEventListener("click", () => {
    state.defType2 = -1;
    state.defSlot = 1;
    api.render();
  });

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-def]")) {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.def);
      if (state.defSlot === 1) {
        // Picking the primary type that is already the secondary one drops it.
        if (state.defType2 === idx) state.defType2 = -1;
        state.defType1 = idx;
      } else if (idx === state.defType1) {
        state.defType2 = -1;
      } else {
        state.defType2 = idx;
      }
      api.render();
    });
  }
}
