# RaidHuddle

![RaidHuddle Counters view](site/screenshots/counters.png)

**A tiny, offline-first companion for raid hour.** IV calculator, league
ranks, raid counters, evolution chains, a raid clock, a type chart and a
private party room, in one small app that needs no account and no network
after the first load.

> **Project status:** final snapshot, prepared for retirement. This repository,
> this README, the live website at [raidhuddle.freebuff.site](https://raidhuddle.freebuff.site)
> (source in [`site/`](site/index.html)) and the screenshots are the record of
> what was built, how it works and why. It was never a commercial release; the
> open pre-release items are listed in [`docs/RELEASE.md`](docs/RELEASE.md).
>
> **Live site:** [raidhuddle.freebuff.site](https://raidhuddle.freebuff.site) · **Source:** [github.com/Bindles/raidhuddle](https://github.com/Bindles/raidhuddle) · **Project map:** [Bindles/bindles](https://github.com/Bindles/bindles/blob/main/PROJECT_MAP.md)

## Why this exists

Raid hour is loud. A group has seconds to answer the same questions: Can I
finish this power-up? Which attackers beat this boss? Who is ready? When does
the egg hatch? Most tools answer one of those, need an account, carry ads or
ship a large app. RaidHuddle is the opposite bet:

- **Small.** The app shell is about 76 KB raw (20 KB gzipped JavaScript plus
  CSS, HTML and files). The whole game dataset is 108 KB raw, about 38 KB
  brotli. First load is about 64 KB compressed.
- **Offline first.** The service worker caches the shell and the dataset on
  the first load. Counters, IVs, league ranks, types, evolution chains and the
  rotation snapshot keep working in airplane mode.
- **No account, no tracking, no live game API.** The team travels in a share
  link. The room server is one small in-memory process.
- **Licensed data only.** The game data comes from three sources with explicit
  licences (MIT or CC BY 4.0); the raid rotation is a hand-entered community
  snapshot with attribution only. No live game API, no scraping, no unlicensed
  PokeMiners dump, and no game artwork or sprites. See
  [Data and licences](#data-and-licences).
- **Honest limits.** The app shows normal candy costs and not event windows.
  The raid rotation is a hand-entered snapshot. PvE stats and evolution
  branches have known gaps. Those limits are written down, not hidden.

## What it does

| Feature | What you get |
|---|---|
| **IV calculator** | Enter species, level, CP and HP to find matching attack / defence / stamina spreads. |
| **Power-up planner** | Stardust, candy and candy XL to reach level 40 and 50, plus the next fast-move damage breakpoint against the current Counters boss. |
| **League ranks** | Great League (1500) and Ultra League (2500) top spreads by stat product, and a rank for any 0–15 IV spread out of all 4,096 spreads. |
| **Evolution chains** | Root-to-leaf evolution paths with normal candy costs. Other species in the chain are tappable on both the species card and the Counters boss card. |
| **Raid counters** | Ranked attackers against a boss using the boss's own fast and charged moves: DPS, bulk-weighted power, a top 12 table, a six-slot team with combined DPS and level 20→40 build cost. |
| **Raids and clock** | A hand-entered rotation snapshot with live and upcoming times and a data-age label; an egg or live-raid countdown that can be shared by link. |
| **Party room** | Share the team with a link (no server). Or create a 4-letter room for ready dots, chat, local mute, report-to-remove and unique display names. |
| **Type chart** | Attacking type against one or two defending types, with the combined multiplier and the super-effective / not-very-effective lists. |
| **Installable PWA** | Web manifest, icon, standalone display, offline start and service-worker update on a new build. |

### The evolution work

The final feature work added real GO evolution chains:

- The bundled evolution data comes from the MIT-licensed
  `pokemongo-dev-contrib` game-master snapshot of 2022-04-13. No newer
  licensed raw snapshot with `evolutionBranch` and `candyCost` exists.
- Twenty real GO evolutions missing from that snapshot are in
  [`pipeline/evolution-supplement.ts`](pipeline/evolution-supplement.ts).
  Nineteen follow PvPoke MIT family links; Hisuian Goodra is a manual
  correction because PvPoke links it to base Sliggoo. Costs come from the
  devcontrib branches: 17 edges name a direct anchor edge and three stage
  edges use the modal 100-candy stage cost.
- Alolan Raichu, Alolan Marowak, Alolan Exeggutor and Galarian Weezing are
  event-only GO evolutions. They are included with normal candy and labelled
  as event-only; event windows are not shown.
- Kleavor is excluded because GO has no Scyther-to-Kleavor evolution method.
  Special-cost families (Applin / Dipplin / Hydrapple) and Gen 9 non-starter
  lines without a licensed cost anchor are omitted. Temporary Mega and Primal
  evolutions use Mega Energy and are excluded.
- The built graph has 732 edges (476 base + 256 shadow) linking 1,234
  species. The same renderer shows the chain on the species card and the
  Counters boss card. On Counters, tapping a species switches the boss and
  recomputes the counters.

## Screenshots

All screenshots are of the built app and show only its own text interface.
They live in [`site/screenshots/`](site/screenshots).

| | |
|---|---|
| ![Counters](site/screenshots/counters.png) **Counters** — boss card with evolution chain, ranked attackers, team bar | ![IV calculator](site/screenshots/iv-calculator.png) **IV calculator** — species card, evolution chain, power-up planner |
| ![League ranks](site/screenshots/league-ranks.png) **League ranks** — top spreads and IV rank | ![Raids](site/screenshots/raids.png) **Raids** — shared raid clock and rotation snapshot |
| ![Party](site/screenshots/party.png) **Party** — share link and live room | ![Types](site/screenshots/types.png) **Types** — combined type multiplier |

Mobile layout (390×844 touch viewport):

| | |
|---|---|
| ![Mobile Counters](site/screenshots/mobile-counters.png) **Mobile Counters** | ![Mobile evolution branches](site/screenshots/mobile-evolution.png) **Mobile evolution branches** |

The full gallery, the how-and-why story and the run steps are on the live
website: [raidhuddle.freebuff.site](https://raidhuddle.freebuff.site). The site
source is [`site/index.html`](site/index.html); it needs no server and no build
step.

## How it works

### Data pipeline

```text
licensed sources ─► bun run fetch:data ─► data/raw/ (gitignored)
      │
      ├─ bun run build:dataset ─► datasets/pgx-<id>.bin   (PGX3, 108,080 bytes)
      │                        └► datasets/manifest.json   (sources, counts, hashes)
      │
      ├─ bun run verify        ─► round-trip, field checks, evolution graph, game math
      │
      └─ bun run build:web     ─► web/dist/  (app.js, style.css, sw.js, dataset copy)
```

- **`pipeline/fetch.ts`** downloads the four raw files into `data/raw/` (not
  committed). **`pipeline/build-dataset.ts`** merges them into one packed
  `PGX3` blob: sorted fixed-width columns and one string table, so the browser
  can open typed-array views with no parsing per row.
  `datasets/manifest.json` records source hashes, licences, counts and the
  evolution summary. The blob is committed so CI can measure it without
  network access.
- **`pipeline/verify.ts`** re-opens the blob and checks dataset invariants and
  game math (692 field checks on a clean checkout, including the IV solver,
  league spreads, ranks, movesets and counter canary). When `data/raw/` is
  present from `bun run fetch:data`, it also round-trips all four upstream
  dumps and re-derives the evolution graph and the 20 supplement edges (29,047
  field checks). `--dataset-only` forces the clean-checkout path.
- **`pipeline/evolution-supplement.ts`** holds the 20 supplemental edges: 17
  with devcontrib candy anchors, three stage edges on the modal 100-candy
  stage cost, and the Hisuian Goodra exception.
- **`src/dataset/`** is the shared reader, writer, CP math and format
  constants. `PGX3` section 8 stores sorted `from` / `to` species indices and
  the normal candy cost.
- **`data/rotations.json`** is a hand-entered community snapshot (LeekDuck +
  Pokémon GO Hub, dated 2026-12-15). It is never fetched automatically. The
  app loads the bundled copy first and refreshes it network-first with a
  cached fallback.

### Web app

No framework: TypeScript modules in `web/src/` build HTML strings and wire
events after each render. `web/src/views/` holds one view each (IV, Counters,
Raids, Party, Types). `web/src/evolution.ts` is the shared evolution chain
renderer. `web/src/counters.ts`, `pvp.ts`, `iv.ts` and `planner.ts` hold the
formulas. A service worker (`web/sw.js`) precaches the shell and the hashed
dataset. `scripts/build-web.ts` versions the cache by shell hash plus dataset
id, so a new build replaces the old one. The full module map is in
[`docs/contracts.md`](docs/contracts.md).

### Room server

`scripts/room-server.ts` is one Bun process that serves `web/dist` and the
room API on the same origin. `scripts/room-store.ts` keeps all room rules pure
and in memory: 4-letter codes, unique display names, six party slots, ready
toggles, chat with rate limits, local mute by player id, and report removes a
message at once. Rooms live in memory only and are deleted when the last
player leaves. No accounts, no database and no PII logs.

### Checks and budgets

Every gate is a plain Bun script with an exit code:

| Command | What it covers |
|---|---|
| `bun run typecheck` | TypeScript over the app, pipeline, scripts and checks. |
| `bun run verify` | Dataset checks and game-math canaries (692 field checks on a clean checkout). With `data/raw/` from `bun run fetch:data`, it also round-trips all four upstream dumps (29,047 field checks, including evolution edges and supplement anchors); `--dataset-only` forces the smaller run. |
| `bun run rotation:check` | Rotation snapshot shape, species ids and dates. |
| `bun run release:check`, `bun scripts/release-gate.ts --release` | App name on every shipped surface, licensed-source allow-list, notices and provenance. |
| `for f in pipeline/checks/*.ts; do bun "$f" \|\| exit 1; done` | Narrow checks: bench, counters, evolution (24,941 checks), hash, planner, release, room, room client, rotation, workflow. |
| `bun run check:pwa` | 12 mobile-emulation steps: install fields, five tabs, IV rank, planner, evolution links and branching, Counters boss evolution links, raids, party room, offline reload, cache version, service-worker update. |
| `bun run measure:flows` then `REQUIRE_FLOWS=1 bun run budget:ci` | Request, byte and benchmark caps against the built app; 19 checks pass. |

`budget.json` holds the caps and the deterministic baseline (dataset bytes, web
JS / CSS / shell bytes, species / move / evolution counts, shell files). Live
measurements (flows, cold load, heap) are cap-only. CI runs the same steps from
[`.github/workflows/budget.yml`](.github/workflows/budget.yml).

## Run it

Requirements: [Bun](https://bun.sh) and, for browser checks, Chromium via
Playwright (`bunx playwright install chromium`).

```sh
bun install
bun run build:web          # builds web/dist from the committed dataset blob
bun run serve              # http://127.0.0.1:5173 (static app)
# or serve the app and party rooms from one process:
PORT=8788 bun scripts/room-server.ts
```

- If `PORT` is set in your shell, `bun run serve` uses it. Set `PORT=5173` to
  force the default.
- Open the live project website at
  [raidhuddle.freebuff.site](https://raidhuddle.freebuff.site), or open
  [`site/index.html`](site/index.html) from disk. The site is plain HTML and CSS
  with relative paths, so it can also be hosted as-is from `site/`.
- Refresh data (needs network): `bun run fetch:data`, then
  `bun run build:dataset`, `bun run verify`, `bun run build:web`.
- Run every gate: see the table above. The CI workflow is the canonical order.

## Project map

```text
web/            PWA source, styles, service worker (web/dist is built and gitignored)
src/dataset/    PGX3 format, reader / writer, CP formula
pipeline/       fetch, dataset build, evolution supplement, verify, rotation, checks/
scripts/        build-web, serve, room server / store, release gate, budget, PWA / flow / bench checks
data/           PROVENANCE, ROTATION, rotations.json (raw dumps are gitignored)
datasets/       built blob + manifest.json (committed)
docs/           RELEASE.md, contracts.md, DEVICE_CHECK.md, delivery-log.md
site/           static project website: index.html, style.css, icon.svg, screenshots/
benchmarks/     competitor and efficiency measurement records
budget.json     caps and deterministic baselines
```

## Data and licences

| Source | Licence | Used for |
|---|---|---|
| [`pvpoke/pvpoke`](https://github.com/pvpoke/pvpoke) `gamemaster.json` | MIT | Species, base stats, types, movesets, PvP move stats, ids, and family links for 19 evolution-supplement edges |
| [Doctor Pokegogo](https://doctorpokegogo.com/en/pokego-dataset) `moves_enriched.json` and `pokego-dataset.json` | CC BY 4.0 | PvE move power, duration and energy; Japanese-to-English move names (data modified, as described in the notices) |
| [`pokemongo-dev-contrib/pokemongo-game-master`](https://github.com/pokemongo-dev-contrib/pokemongo-game-master) | MIT | CP multiplier table, type chart, fallback PvE stats (19 moves), evolution branches and candy costs (snapshot 2022-04-13) |
| Raid rotation snapshot | Attribution only | Hand-entered dates and bosses from LeekDuck and Pokémon GO Hub |

No PokeMiners data is used: its old dump had no licence. The app ships no game
artwork, sprites or official logos; the screenshots in this repository show
only the app's own text interface. Required credit lines, the full MIT texts and the
modification note are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
Source details and known gaps are in
[`data/PROVENANCE.md`](data/PROVENANCE.md).

This is an unofficial fan project. Pokémon names and marks belong to their
owners. It is not affiliated with or endorsed by them.

## Retirement status and open items

This snapshot is the hand-off record for retirement. The repository engineering
gates are green as of 2026-12-16, but these items were never completed and
block a commercial release ([`docs/RELEASE.md`](docs/RELEASE.md)):

- Formal trademark clearance for the name `RaidHuddle` (only a preliminary
  screen was done). This is not legal advice.
- Written confirmation from PvPoke (or counsel sign-off) that its repository
  MIT licence covers `gamemaster.json`.
- Real-device checks on iOS Safari and a low-end Android phone
  ([`docs/DEVICE_CHECK.md`](docs/DEVICE_CHECK.md)).
- Data refreshes: 19 PvE moves still use the older devcontrib fallback;
  evolution branches use a 2022 snapshot plus the 20-edge supplement and still
  omit special-cost and Gen 9 non-starter lines.
- Room server data-minimisation review.

Docs: [live site](https://raidhuddle.freebuff.site) · [release gate and licences](docs/RELEASE.md) · [module contracts](docs/contracts.md) · [data provenance](data/PROVENANCE.md) · [third-party notices](THIRD_PARTY_NOTICES.md) · [real-device checklist](docs/DEVICE_CHECK.md) · [delivery log](docs/delivery-log.md) · [website source](site/index.html)
