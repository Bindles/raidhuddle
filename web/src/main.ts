import { Dataset, type Move, type Species } from "../../src/dataset/reader";
import { deriveSpeciesId } from "../../src/dataset/format";
import { DATASET_ID, DATASET_PATH } from "./generated/dataset";
import { createState, type AppApi, type Entry, type View, type ViewContext } from "./state";
import { renderCalc, wireCalc } from "./views/calc";
import { computeCounters, renderCounters, wireCounters } from "./views/counters";
import { renderRaids, clockText, wireRaids } from "./views/raids";
import { renderTypes, wireTypes } from "./views/types";
import { esc } from "./ui";
import { loadRotation } from "./rotation";
import { TEAM_SIZE, loadTeam, saveTeam as persistTeam } from "./team";
import { parseClockHash, parsePartyHash } from "./hash";
import { mountParty, type PartyHost } from "./party-room";

const state = createState();

let ds: Dataset | null = null;
let entries: Entry[] = [];
let moveById = new Map<string, Move>();
let rotationLoading = false;
let unmountParty: (() => void) | null = null;

const appRoot = document.getElementById("app");
if (!appRoot) throw new Error("#app missing");
const app: HTMLElement = appRoot;

const speciesOf = (i: number): Species => {
  if (!ds) throw new Error("dataset not loaded");
  return ds.speciesAt(i);
};

function ctx(): ViewContext {
  if (!ds) throw new Error("dataset not loaded");
  return { ds, state, entries, moveById, speciesOf };
}

function search(query: string, limit = 8): Entry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: Entry[] = [];
  const has: Entry[] = [];
  for (const e of entries) {
    const name = e.name.toLowerCase();
    if (name.startsWith(q)) {
      if (starts.length < limit) starts.push(e);
    } else if (name.includes(q)) {
      if (has.length < limit) has.push(e);
    }
    if (starts.length >= limit) break;
  }
  return [...starts, ...has].slice(0, limit);
}

function saveTeam(): void {
  persistTeam(state.team);
}

function copyText(text: string, btn?: HTMLButtonElement): void {
  const done = (): void => {
    if (!btn) return;
    const label = btn.textContent ?? "";
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = label;
    }, 1200);
  };
  try {
    void navigator.clipboard.writeText(text).then(done, () => {
      window.prompt("Copy this link", text);
    });
  } catch {
    window.prompt("Copy this link", text);
  }
}

const partyHost: PartyHost = {
  getTeam: () => state.team,
  speciesName: (index) => {
    try {
      return speciesOf(index).name;
    } catch {
      return "";
    }
  },
  copy: copyText,
};

/** Rotation loads when the Raids tab is opened, so a cached cold boot makes no data request. */
function ensureRotation(): void {
  if (state.rotation !== null || rotationLoading) return;
  rotationLoading = true;
  void loadRotation().then((loaded) => {
    state.rotation = loaded;
    rotationLoading = false;
    if (state.view === "raids") render();
  });
}

function readClockHash(): void {
  const parsed = parseClockHash(location.hash);
  if (!parsed) return;
  state.timer = parsed.timer;
  // Opening a shared raid link should also target that boss in Counters.
  if (parsed.boss >= 0) state.boss = parsed.boss;
}

/** Shared party link: replace the team only when at least one index is valid. */
function readPartyHash(speciesCount: number): void {
  const fromLink = parsePartyHash(location.hash, speciesCount);
  if (fromLink) state.team = fromLink;
}

/** Only touches the one text node, so a live countdown never re-renders the view. */
function tickClock(): void {
  const el = document.getElementById("clock");
  if (el) el.textContent = clockText(state);
}

/** Raid rows jump straight to Counters with the tier the planner should use. */
function openCountersFor(bossIdx: number, tier: 1 | 3 | 5): void {
  state.boss = bossIdx;
  state.bossTier = tier;
  state.counters = null;
  state.view = "counters";
  render();
  computeCounters(api);
}

const api: AppApi = {
  app,
  ctx,
  render,
  search,
  saveTeam,
  copyText,
  openCountersFor,
};

// --------------------------------------------------------------- render ----
const TABS: Array<[View, string]> = [
  ["calc", "IV"],
  ["counters", "Counters"],
  ["raids", "Raids"],
  ["party", "Party"],
  ["types", "Types"],
];

function render(): void {
  if (!ds) return;
  unmountParty?.();
  unmountParty = null;
  const c = ctx();
  const body =
    state.view === "calc"
      ? renderCalc(c)
      : state.view === "counters"
        ? renderCounters(c)
        : state.view === "raids"
          ? renderRaids(c)
          : state.view === "party"
            ? `<section><div id="party-root"></div></section>`
            : renderTypes(c);

  app.innerHTML = `
    <nav class="tabs">
      ${TABS.map(
        ([v, label]) =>
          `<button data-view="${v}" class="${state.view === v ? "on" : ""}"
             aria-current="${state.view === v ? "page" : "false"}">${label}</button>`,
      ).join("")}
    </nav>
    <main>${body}</main>
    <footer><span>${esc(DATASET_ID)} · offline</span><span id="net">${navigator.onLine ? "online" : "offline"}</span></footer>`;

  if (state.view === "party") {
    const root = app.querySelector<HTMLElement>("#party-root");
    if (root) unmountParty = mountParty(root, partyHost);
  }
  wire();
}

// ----------------------------------------------------------------- wire ----
function wire(): void {
  for (const btn of app.querySelectorAll<HTMLButtonElement>("nav.tabs button")) {
    btn.addEventListener("click", () => {
      state.view = (btn.dataset.view as View) ?? "calc";
      if (state.view === "raids") ensureRotation();
      // A boss can be chosen from the raid clock now, so entering the view must
      // fetch the ranking if it is missing rather than showing "Computing…".
      if (state.view === "counters" && state.boss >= 0 && state.counters === null) {
        computeCounters(api);
        return;
      }
      render();
    });
  }

  if (state.view === "calc") wireCalc(api);
  else if (state.view === "counters") wireCounters(api);
  else if (state.view === "raids") wireRaids(api);
  else if (state.view === "types") wireTypes(api);
}

// ----------------------------------------------------------------- boot ----
async function load(): Promise<void> {
  const res = await fetch(DATASET_PATH, { cache: "force-cache" });
  if (!res.ok) throw new Error(`dataset ${res.status}`);
  ds = Dataset.open(await res.arrayBuffer());

  const n = ds.stats.speciesCount;
  const c = ds.columns;
  entries = new Array<Entry>(n);
  for (let i = 0; i < n; i++) {
    const name = ds.string(c.nameIdx[i] ?? 0);
    entries[i] = { i, name, id: deriveSpeciesId(name) };
  }
  for (let i = 0; i < ds.stats.moveCount; i++) {
    const m = ds.moveAt(i);
    moveById.set(m.id, m);
  }

  state.team = loadTeam()
    .filter((i) => i >= 0 && i < n)
    .slice(0, TEAM_SIZE);
}

async function boot(): Promise<void> {
  try {
    readClockHash();
    await load();
    // A shared link is untrusted input: drop an index that does not exist.
    const speciesCount = ds!.stats.speciesCount;
    if (state.boss >= speciesCount) state.boss = -1;
    if (state.timer && state.timer.boss >= speciesCount) {
      state.timer = { ...state.timer, boss: -1 };
    }
    readPartyHash(speciesCount);
    render();
    if (state.view === "raids") ensureRotation();
    setInterval(tickClock, 1000);
  } catch (err) {
    app.innerHTML = `<p class="empty">Could not load the dataset.<br>${esc(String(err))}</p>`;
  }
}

const netLabel = (): void => {
  const net = document.getElementById("net");
  if (net) net.textContent = navigator.onLine ? "online" : "offline";
};
window.addEventListener("online", netLabel);
window.addEventListener("offline", netLabel);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    /* offline mode unavailable; the app still works online */
  });
}

void boot();
