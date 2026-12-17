# Module contracts (current)

Wave-by-wave delivery history lives in `docs/delivery-log.md`. This file is the
current map and the seams new work must keep.

## Web app (`web/src`)

- `main.ts`: boot, dataset decode, search, clipboard, tabs, render,
  `openCountersFor`, `ensureRotation`. Calls the active view's `wireX(api)`
  after each render.
- `state.ts`: `AppState`, `ViewContext`, `AppApi` (`app`, `ctx()`, `render()`,
  `search()`, `saveTeam()`, `copyText()`, `openCountersFor(bossIdx, tier)`).
- `hash.ts` (pure): `parseClockHash`, `parsePartyHash`, `clockShareHash`.
  `t` and `b` must be digit-only safe integers (`t` > 0); malformed values
  give no timer or boss = -1. Boot drops out-of-range boss ids.
- `team.ts`: `TEAM_SIZE`, `loadTeam()`, `saveTeam(team)`.
- `ui.ts` (HTML string helpers: `esc`, chips, tables) and `dom.ts` (`el` for
  party DOM nodes; text uses `textContent`).
- `party-link.ts` (pure codec: `encodePartyParam`, `decodePartyParam`,
  `partyLinkUrl`), `party-share.ts` (`buildShareCard(host)`),
  `room-client.ts` (pure socket client `createRoomClient(onEvent, wsBase?)`
  with events `open`/`state`/`chat`/`error`/`close` and `connect`, `send`,
  `close`, `isOpen`), `party-room.ts` (`PartyHost`, `mountParty(root, host)`;
  local mute keyed by player id; no server text in `innerHTML`).
- `rotation.ts`, `pvp.ts`, `iv.ts`, `counters.ts`, `planner.ts`, `evolution.ts`:
  data and logic modules with narrow checks. `evolution.ts` has pure
  `evolutionPaths(ds, index)` (root-to-leaf paths containing the selected
  species; branches stay separate) and `renderEvolutionChain(ds, species)`;
  other chain species are `[data-evo-pick]` buttons.
- `views/*`: `renderX(ctx): string` plus `wireX(api): void` for calc, counters,
  raids and types; `plannerCard` is pure; calc owns rank/spread updates;
  `speciesCard` includes the evolution block, and `wireCalc` wires
  `[data-evo-pick]` to switch `calcSpecies`, clear results/spreads/rank and
  recompute league spreads on the League ranks tab; `bossContext` includes the
  same evolution block, and `wireCounters` wires its `[data-evo-pick]` buttons
  to switch the boss and recompute counters; counters owns exported
  `computeCounters(api)`, memoized by dataset and boss.

## Share links and clock

- `#p=3.10.42` carries party species indices (max 6 unique).
- `#t=<epoch ms>&k=egg|raid&b=<boss index>` carries a raid timer. Both `t`
  and `b` must be digit-only safe integers (`t` > 0); malformed values give no
  timer and boss -1. `clockShareHash` omits timers with an invalid start. Boot
  drops a boss index that is not in the dataset from both `state.boss` and
  `state.timer.boss`.

## Room server and party rooms

- `scripts/room-store.ts` (pure in-memory rules): limits, cleaning, unique
  display names, create/join/leave/ready/chat, rate limits, idle sweep and
  empty-room deletion. Exact limits live in that file and
  `pipeline/checks/room.ts`. Chat messages with a word from the small static
  `BLOCKED_WORDS` list are rejected; it is a basic filter, so spaced letters
  can bypass it. Display names with a blocked word become `Player`. A report
  cannot target your own message, is rate-limited per connection, removes the
  message from room memory at once and keeps no report record or copy.
- `scripts/room-server.ts`: env (`PORT`, `ROOM_DIST`, `ROOM_STATS`), static
  serving, HTTP/WebSocket glue and stats. Routes, frames and stats live in this
  file and `web/src/room-client.ts`; bad room closes 4004, full room closes
  4005, and `ROOM_STATS=1` exposes `/api/stats`. Client frames are chat, ready
  and report (`messageId`); prints `room server on http://127.0.0.1:<port>`.

## Scripts and checks

- `scripts/static.ts`: `MIME`, `staticHeaders(file, extra?)`,
  `staticFileFor(dist, urlPathname)` (safe decode, reject escapes/NUL, fall back
  to `index.html`). Used by serve, room-server and the benchmark server.
- `scripts/room-proc.ts`: `startRoomServer({ env?, dist? })` → `{ url, stop() }`
  (spawns on `PORT=0`, sets `ROOM_DIST` when `dist` is given).
- `scripts/bench-keys.ts`: `BENCH_VALUES` maps `bench.*` budget keys to
  `benchmarks/efficiency.json` value fields; shared by the budget gate, bench
  check and workflow check.
- `scripts/check-pwa.ts`: 12 mobile-emulation steps, including evolution chain
  links and branching wrap, Counters boss evolution links, mute and unique
  names, shared party and clock links, raid-row jump to Counters, offline
  reload, and service-worker update (new cache active, old cache gone, reload
  online and offline).
- `pipeline/fixture.ts`: `ROOT`, `loadDataset()`, `moveMap(ds)`,
  `findSpecies(ds, id)`; used by checks and `verify.ts`.
- `pipeline/checks/*`: bench, counters, evolution, hash, planner, release, room,
  room-client, rotation, workflow. Run all with:
  `for f in pipeline/checks/*.ts; do bun "$f" || exit 1; done`
- `pipeline/checks/workflow.ts`: required workflow steps and order, referenced
  package scripts and paths, budget pending/bench caps, and reachability of
  top-level `scripts/*.ts` and `pipeline/*.ts` files from workflow/package
  entry points.

## Budgets (`budget.json`, `scripts/budget.ts`)

- Caps: dataset raw/gzip/brotli, web JS/CSS/shell bytes, flow requests/bytes
  and bench install/cold-load/heap/warm values.
- Deterministic dataset and web values ratchet against `baseline`. `flows.*` and
  `bench.*` are live measurements: cap only, no baseline ratchet. Missing bench
  values always fail (run `bun run bench:efficiency`); missing flow values fail
  when `REQUIRE_FLOWS=1` (CI). `--update` records only non-live values.
- Floors: species, moves, evolution edges and shell files (values in
  `scripts/budget.ts`).

## Data, rotation, release

- Dataset: `pipeline/fetch.ts`, `pipeline/build-dataset.ts`, `pipeline/verify.ts`,
  `pipeline/evolution-supplement.ts` (20-edge PvPoke family supplement, one
  manual Hisuian Goodra correction, devcontrib-derived costs),
  `data/PROVENANCE.md` (sources, licences, gaps) and
  `datasets/manifest.json` (sources, counts, evolution summary).
- Format `PGX3`: section 8 `Evolution` stores sorted `from`/`to` species
  indices and normal candy cost `u16` columns; `src/dataset/format.ts` and
  `src/dataset/reader.ts` own layout, validation and `ds.evolutionLinks(index)`.
  Event-only branches are included with normal candy and labelled in the
  evolution block; Kleavor has no GO evolution method and is not an edge.
- Rotation: `data/rotations.json`, `data/ROTATION.md`,
  `pipeline/rotation.ts --check`.
- Release: name `RaidHuddle`; rules in `scripts/release-rules.ts`, file reader in
  `scripts/release-gate.ts`, tests in `pipeline/checks/release.ts`, checklist and
  legal notes in `docs/RELEASE.md`.
- Manual real-phone checks: `docs/DEVICE_CHECK.md`.

## Documentation and website

- `README.md`: project overview: why the app exists, features, screenshots,
  how the data pipeline, evolution supplement, web app and room server work,
  run steps, data and licences, and retirement status.
- `site/`: self-contained static project website (`index.html`, `style.css`,
  `icon.svg`, `screenshots/*.png`). Plain HTML and CSS with relative paths; no
  build step. Published at <https://raidhuddle.freebuff.site>. Open
  `site/index.html` directly or host the `site/` folder. Screenshots show the
  built app only; no game artwork is used.
- Snapshot docs: `README.md` and `site/` describe the same facts as this file,
  `docs/RELEASE.md`, `data/PROVENANCE.md` and `THIRD_PARTY_NOTICES.md`.

## Commands

`bun run typecheck` · `bun run verify` · `bun run rotation:check` ·
`bun run release:check` · `bun run build:web` · `bun scripts/bench-efficiency.ts` ·
checks loop · `bun run check:pwa` · `bun run measure:flows` ·
`REQUIRE_FLOWS=1 bun run budget:ci`
