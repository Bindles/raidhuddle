import type { Species } from "../../../src/dataset/reader";
import type { AppApi, AppState, TimerState, ViewContext } from "../state";
import { esc, chip } from "../ui";
import { picker, bindPicker } from "./shared";
import { freshness, raidRows, speciesResolver, type RaidRow, type RotationData } from "../rotation";
import { clockShareHash } from "../hash";

const EGG_MS = 60 * 60_000;
const RAID_MS = 45 * 60_000;

/**
 * A user-started countdown, the one raid-day job that needs no server and no
 * Niantic data: an egg hatches 60 minutes after it appears, a raid runs 45.
 * The share link carries the start time, so everyone's phone agrees.
 */
export function clockEnd(timer: Pick<TimerState, "kind" | "start">): number {
  const hatch = timer.start + EGG_MS;
  return (timer.kind === "egg" ? hatch : timer.start) + RAID_MS;
}

/** The boss a running clock was started for, or null when none was chosen. */
export function timerBossName(
  state: AppState,
  speciesOf: (index: number) => Species,
): string | null {
  const boss = state.timer?.boss ?? -1;
  return boss >= 0 ? safeName(boss, speciesOf) : null;
}

function safeName(index: number, speciesOf: (index: number) => Species): string | null {
  try {
    return speciesOf(index).name;
  } catch {
    return null;
  }
}

export function clockText(state: AppState): string {
  const timer = state.timer;
  if (!timer) return "Start a clock when an egg appears or a raid goes live.";

  const hatch = timer.start + EGG_MS;
  const end = clockEnd(timer);
  const now = Date.now();
  if (now >= end) return "Finished";

  // Before the hatch the useful number is the hatch; afterwards, the raid end.
  const target = timer.kind === "egg" && now < hatch ? hatch : end;
  const left = target - now;
  const minutes = Math.floor(left / 60_000);
  const seconds = String(Math.floor((left % 60_000) / 1000)).padStart(2, "0");
  const label = timer.kind === "egg" && now < hatch ? "Hatches in" : "Raid ends in";
  return `${label} ${minutes}:${seconds}`;
}

function clockCard(ctx: ViewContext): string {
  const { state } = ctx;
  const timer = state.timer;
  const finished = timer !== null && Date.now() >= clockEnd(timer);
  const boss = timer ? timerBossName(state, ctx.speciesOf) : null;
  const badge = !timer
    ? ""
    : finished
      ? `<span class="chip soft">done</span>`
      : `<span class="chip soft">${timer.kind === "egg" ? "egg" : "live"}</span>`;

  return `<div class="card">
    <div class="card-head">
      <div class="row"><span class="title">Raid clock</span>${boss ? chip(boss) : ""}</div>
      ${badge}
    </div>
    ${picker(ctx, "clock-boss", "Raid boss", state.boss, "Optional — e.g. Kyogre")}
    <div class="clock" id="clock">${esc(clockText(state))}</div>
    <div class="row" style="margin-top:10px">
      <button class="ghost" data-clock="egg">Egg spotted</button>
      <button class="ghost" data-clock="raid">Raid live</button>
      <button class="ghost" data-clock="share">Copy link</button>
      ${timer ? `<button class="ghost" data-clock="clear">Clear</button>` : ""}
    </div>
  </div>`;
}

function span(ms: number): string {
  const abs = Math.max(0, ms);
  const d = Math.floor(abs / 86_400_000);
  const h = Math.floor((abs % 86_400_000) / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function timeLabel(row: RaidRow, now: number): string {
  if (row.live) return `ends in ${span(row.end - now)}`;
  if (now < row.start) return `starts in ${span(row.start - now)}`;
  return `ended ${span(now - row.end)} ago`;
}

function sourceLine(data: RotationData, origin: "bundled" | "network" | "cache", now: number): string {
  const fresh = freshness(data, now);
  const name = esc(data.sourceName ?? data.source);
  const safeUrl =
    typeof data.sourceUrl === "string" && data.sourceUrl.startsWith("https://")
      ? data.sourceUrl
      : null;
  const link = safeUrl
    ? `<a href="${esc(safeUrl)}" target="_blank" rel="noreferrer">${name}</a>`
    : name;
  const copy = origin === "network" ? "" : " · offline copy";
  return `${link} · ${esc(fresh.label)}${copy}`;
}

function rotationBlock(ctx: ViewContext, data: RotationData, origin: "bundled" | "network" | "cache"): string {
  const now = Date.now();
  const fresh = freshness(data, now);
  const rows = raidRows(data, now, speciesResolver(ctx.entries));
  const liveCount = rows.filter((r) => r.live).length;

  const banners: string[] = [];
  if (data.source === "sample") {
    banners.push(`<div class="banner">
      <span>⚠</span>
      <span><strong>Sample rotation.</strong> Hand-maintained placeholder, not live game
        data. The dates are not real.</span>
    </div>`);
  } else if (fresh.stale) {
    banners.push(`<div class="banner">
      <span>⚠</span>
      <span><strong>Rotation is ${fresh.ageDays} days old.</strong> Check the source or
        the in-game raid list before relying on it.</span>
    </div>`);
  }

  const list = rows.length === 0
    ? `<p class="empty">No raids listed.</p>`
    : `<ul class="raids">${rows
        .map(({ entry, live, speciesIdx }) => {
          const badge = entry.tag ?? `T${entry.tier}`;
          return `<li class="${live ? "live" : ""}">
          <button class="raid" data-boss="${speciesIdx}" data-tier="${entry.tier === 1 || entry.tier === 3 ? entry.tier : 5}"${speciesIdx < 0 ? " disabled" : ""}>
            <span class="tier">${esc(badge)}</span>
            <span class="raid-name">${esc(entry.label)}</span>
            <span class="raid-time">${esc(timeLabel({ entry, live, start: Date.parse(entry.start), end: Date.parse(entry.end), speciesIdx }, now))}</span>
          </button>
        </li>`;
        })
        .join("")}</ul>`;

  return `<p class="muted">${sourceLine(data, origin, now)} · ${liveCount} live</p>
    ${banners.join("")}
    ${list}
    <p class="muted">Tap a boss to rank counters against it. Times are device-local.</p>`;
}

export function renderRaids(ctx: ViewContext): string {
  const rotation = ctx.state.rotation;
  if (!rotation) {
    return `<section>
      ${clockCard(ctx)}
      <p class="empty">Loading raids…</p>
    </section>`;
  }
  return `<section>
    ${clockCard(ctx)}
    ${rotationBlock(ctx, rotation.data, rotation.origin)}
  </section>`;
}

/** Event listeners for the raid clock, its boss picker and the rotation rows. */
export function wireRaids(api: AppApi): void {
  const { app } = api;
  const state = api.ctx().state;

  bindPicker(api, "clock-boss", (i) => {
    state.boss = i;
    state.bossTier = 5;
    state.counters = null;
    api.render();
  });

  for (const btn of app.querySelectorAll<HTMLButtonElement>("button.raid")) {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.boss);
      if (idx < 0) return;
      const tier = Number(btn.dataset.tier);
      api.openCountersFor(idx, tier === 1 || tier === 3 ? tier : 5);
    });
  }

  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-clock]")) {
    btn.addEventListener("click", () => {
      const action = btn.dataset.clock;
      if (action === "egg" || action === "raid") {
        state.timer = { kind: action, start: Date.now(), boss: state.boss };
        api.render();
      } else if (action === "clear") {
        state.timer = null;
        // Drop the hash too, or a reload resurrects the cleared timer.
        history.replaceState(null, "", location.pathname + location.search);
        api.render();
      } else if (action === "share") {
        const { speciesOf } = api.ctx();
        const url = new URL(location.href);
        const boss = timerBossName(state, speciesOf);
        url.hash = clockShareHash(state.timer, boss);
        api.copyText(url.toString(), btn);
      }
    });
  }
}
