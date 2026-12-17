# Delivery log

This file is the delivery record: card labels say who built each seam. For the
current module map, see `docs/contracts.md`. Details below are historical
snapshots from each delivery wave; values such as step counts or check counts
may have changed.

These seams were fixed before parallel work started. Cards owned disjoint files
and kept the exported names and shapes below; the integrator wired the views.

## Shared view layer (`web/src`)

- `ui.ts` (integrator): `esc`, `colour`, `chip`, `chips`, `pct`, `fmtNum`,
  `mult`, `table(cols, rows, opts)` and the `Column` / `Cell` types.
- `state.ts` (integrator): `View`, `Entry`, `TimerState`, `AppState`,
  `ViewContext`, `createState()`, `AppApi` (`app`, `ctx()`, `render()`,
  `search()`, `saveTeam()`, `copyText()`, `computeCounters()`, `updateRank()`,
  `computeSpreads()`, `openCountersFor(bossIdx, tier)`).
- `team.ts` (integrator): `TEAM_SIZE`, `loadTeam()`, `saveTeam(team)`.
- `views/shared.ts` (integrator): `picker`, `speciesCard`, `rankCard`,
  `rankInput`, `bossContext`, `teamBar`, `showMatches(api, inputId, query, onPick)`,
  `bindPicker(api, inputId, onPick)` (typing shows matches, Enter picks first).
- `views/calc.ts`, `views/counters.ts`, `views/raids.ts`, `views/types.ts`:
  one `renderX(ctx: ViewContext): string` per view, plus `wireX(api: AppApi): void`
  (wave 2 card) that attaches listeners for that view's elements only.
- `views/raids.ts` also exports `clockEnd`, `clockText`, `timerBossName`.

### View wiring (wave 2 card — owns `views/calc.ts`, `views/counters.ts`, `views/raids.ts`, `views/types.ts`)

Keep every `renderX` output byte-identical. Add `wireX(api)` to each view:

- `wireCalc(api)`: `[data-iv]` tab buttons (set `state.ivTab`; when `pvp`, species
  chosen and `state.spreads === null`, call `api.computeSpreads()`, else
  `api.render()`); `[data-cap]` (set cap, clear spreads/rank, `api.render()` then
  `api.computeSpreads()`); `#rank-a`, `#rank-d`, `#rank-s` inputs (write
  `state.rankIv[key]`, call `api.updateRank()`; call it once after binding);
  `bindPicker(api, "calc-species", ...)` clearing results/spreads/rank and
  rendering (then `computeSpreads()` when on the pvp tab); `#calc-level` change;
  `#calc-cp` / `#calc-hp` input (state only, no render); `#calc-go` click →
  same `solveIv` call as today (`api.ctx()` for `ds` and `speciesOf`).
- `wireCounters(api)`: `bindPicker(api, "boss-species", ...)` (boss = pick,
  `bossTier = 5`, `counters = null`, render, `api.computeCounters()`);
  `[data-add]` and `[data-remove]` team buttons (limit 6, unique; then
  `api.saveTeam()` and render).
- `wireRaids(api)`: `bindPicker(api, "clock-boss", ...)` (boss, `bossTier = 5`,
  `counters = null`, render); `[data-clock]` buttons: `egg`/`raid` start the
  timer for `state.boss` and render, `clear` drops the hash with
  `history.replaceState` and renders, `share` builds the `#t=…&k=…&b=…` URL
  with `timerBossName(state, speciesOf)` and calls `api.copyText(url, btn)`;
  `button.raid` clicks call `api.openCountersFor(idx, tier === 1 || tier === 3 ? tier : 5)`.
- `wireTypes(api)`: `[data-atk]`, `[data-slot]`, `[data-clear]`, `[data-def]`
  with the same state updates and render calls as the current `main.ts`.

`main.ts` (integrator) keeps tabs, `render()`, party mount, data loading, hash
parsing and the derived-data helpers, and calls the active view's `wireX(api)`
after each render.

## Planner card — owns `web/src/planner.ts`, `web/src/views/planner.ts`, `pipeline/checks/planner.ts`

```ts
// web/src/planner.ts
export interface PowerUpCost { stardust: number; candy: number; xlCandy: number }
export const MAX_LEVEL: 50;
// Half levels 1..50. toLevel <= fromLevel returns all zeros. Invalid levels throw RangeError.
export function powerUpCost(fromLevel: number, toLevel: number): PowerUpCost;
// count members, each powered from fromLevel to toLevel. count 0..6.
export function teamBuildCost(count: number, fromLevel: number, toLevel: number): PowerUpCost;

export const RAID_BOSS_CPM: { readonly 1: 0.5974; readonly 3: 0.73; readonly 5: 0.79 };
export interface Breakpoint { level: number; damage: number }
// PvE per-hit damage: floor(0.5 * power * atk/def * STAB * effectiveness) + 1.
// atk = (species.atk + ivAtk) * ds.cpm(level); def = (boss.def + 15) * RAID_BOSS_CPM[tier].
// Every half level 1..50 where the fast move's damage is higher than the previous level.
export function fastBreakpoints(
  species: Species, fast: Move, boss: Species, ds: Dataset, ivAtk?: number, bossTier?: 1 | 3 | 5,
): Breakpoint[];
export function nextBreakpoint(
  species: Species, fast: Move, boss: Species, ds: Dataset, afterLevel: number, ivAtk?: number, bossTier?: 1 | 3 | 5,
): Breakpoint | null;
```

```ts
// web/src/views/planner.ts — static HTML, no event handlers, no DOM access.
import type { Dataset, Move, Species } from "../../../src/dataset/reader";
export interface PlannerView {
  ds: Dataset;
  species: Species;
  boss: Species | null;        // current Counters boss, if any
  moveById: Map<string, Move>;
  fromLevel: number;           // current level shown in the IV calculator
  bossTier?: 1 | 3 | 5;        // raid tier for breakpoint CPM; default 5
}
export function plannerCard(v: PlannerView): string;
```

`plannerCard` renders one `.card` titled "Power-up planner". It shows the cost
to reach level 40 and level 50 from `fromLevel` (stardust, candy, candy XL) and,
when `boss` is set, the best PvE fast move's next damage breakpoint after
`fromLevel`. Use existing classes (`card`, `card-head`, `title`, `muted`,
`row`, `chip soft`) and the `table()` helper from `../ui`. Escape all text.

## Counters card — owns `web/src/counters.ts`, `pipeline/checks/counters.ts`

Keep `CounterRow`, `MovesetRow`, `rankCounters(ds, boss, moveById, limit = 12)`
and `bestMovesets(ds, species, moveById, take = 3)` signatures. `rankCounters`
uses the boss's own fast/charged moves: for each attacker, take the worst-case
boss cycle DPS over all legal boss fast+charged PvE pairs (boss and attacker at
level 40, 15/15/15, STAB and type effectiveness included). Bulk becomes
`(defStat * staStat) / incomingDps`; when the boss has no legal PvE moveset,
fall back to the old type-effectiveness bulk. `power` stays normalised to 100.

```ts
// Worst-case boss cycle DPS against this attacker at level 40, 15/15/15; 0 if the boss has no PvE moveset.
export function incomingDps(ds: Dataset, boss: Species, attacker: Species, moveById: Map<string, Move>): number;
```

## Rotation card — owns `data/rotations.json`, `data/ROTATION.md`, `web/src/rotation.ts`, `pipeline/rotation.ts`, `pipeline/checks/rotation.ts`

`data/rotations.json` shape:

```json
{
  "source": "community",
  "sourceName": "LeekDuck + Pokémon GO Hub",
  "sourceUrl": "https://leekduck.com/raid-bosses/",
  "note": "…",
  "updated": "2026-12-15",
  "entries": [
    { "speciesId": "ho_oh", "tier": 5, "label": "Ho-Oh", "tag": "Mega", "start": "2026-12-16T06:00:00", "end": "2026-12-22T22:00:00" }
  ]
}
```

`tier` is 1, 3 or 5. `tag` is optional (`"Mega"`, `"Shadow"`, `"Raid Day"`).
Times with no `Z` are device-local wall-clock time; `start`/`end` parse with
`Date.parse`. Every `speciesId` must exist in the dataset. Entries must have
`end > start`. `updated` is `YYYY-MM-DD`.

```ts
// web/src/rotation.ts
export interface RotationEntry { speciesId: string; tier: number; label: string; start: string; end: string; tag?: string }
export interface RotationData { source: string; sourceName?: string; sourceUrl?: string; note?: string; updated: string; entries: RotationEntry[] }
export interface RaidRow { entry: RotationEntry; start: number; end: number; live: boolean; speciesIdx: number }
export interface RotationState { data: RotationData; origin: "bundled" | "network" | "cache" }
export function parseRotation(value: unknown): RotationData; // throws Error on invalid shape
// Bundled JSON first. Try fetch("/rotations.json", { cache: "no-store" }); valid network data wins and is
// saved to localStorage key "pokegox:rotation" as { data, fetchedAt }; else saved cache; else bundled. Never throws.
export function loadRotation(fetchImpl?: typeof fetch, storage?: Pick<Storage, "getItem" | "setItem">): Promise<RotationState>;
// ageDays = whole days since updated (00:00 local), min 0. stale when ageDays > 7.
export function freshness(data: RotationData, now: number): { ageDays: number; label: string; stale: boolean };
// Resolve speciesId exactly, else first entry id that starts with speciesId. Sort live first, then start asc.
export function raidRows(data: RotationData, now: number, resolve: (speciesId: string) => number): RaidRow[];
```

`pipeline/rotation.ts`: default run validates `data/rotations.json` against the
committed dataset and prints a short report; exit 1 on any invalid entry.
`--check` behaves the same (CI entry point). It never fetches the network.

`data/rotations.json` uses the verified December 2026 snapshot from the
research brief in this conversation. Omit lower-tier regular raids that no
top-tier source confirmed, and say so in `note` and `data/ROTATION.md`.
The licences card owns `data/PROVENANCE.md` and links to `data/ROTATION.md`.

## Room card — owns `scripts/room-server.ts`, `web/src/party-link.ts`, `web/src/party-room.ts`, `pipeline/checks/room.ts`

### Share link (no server)

Hash parameter `p` = species indices, dot separated, max 6 unique integers,
e.g. `#p=3.10.42`. Kept alongside the clock parameters `t`, `k`, `b`.

```ts
// web/src/party-link.ts — pure codec, no DOM (wave 2 split)
export function encodePartyParam(team: number[]): string;            // "3.10.42" ("" for empty)
export function decodePartyParam(raw: string | null, speciesCount: number): number[];
export function partyLinkUrl(team: number[], base?: string): string; // base defaults to location.origin + location.pathname + "#p=" + param

// web/src/party-share.ts — share-link card DOM only
export interface ShareHost {
  getTeam(): number[];
  speciesName(index: number): string;
  copy(text: string, btn?: HTMLButtonElement): void | Promise<void>;
}
export function buildShareCard(host: ShareHost): HTMLElement;

// web/src/party-room.ts — room UI + WebSocket (extends ShareHost)
// Mounts the whole party UI (share link card + raid room card) into root. Returns a cleanup function.
export function mountParty(root: HTMLElement, host: PartyHost): () => void;
```

During the wave `web/src/party.ts` was a thin re-export shim; the integrator
pointed `main.ts` at the two new modules and deleted the shim.
`pipeline/checks/room.ts` imports the codec from `party-link.ts`.

**Local mute (same card):** each other player's row in the room gets a small
`button.mute` (`class="ghost mute"`, `data-mute="<playerId>"`) that reads `Mute`
or `Unmute`. It toggles that player id in an in-memory muted set for the
current room session (no server storage). Keep received messages in a
`ChatMessage[]` array; the chat log renders from that array and hides messages
whose `fromId` is muted and is not `selfId`. Own messages are matched by
`selfId` and are never muted. Toggling the button re-renders the log. All names
and text go through `textContent`, never `innerHTML`.

Party UI uses existing classes plus these classes defined in `web/style.css`:
`party-code`, `players`, `player`, `dot`, `dot.on`, `chat-log`, `chat-msg`,
`from`, `status`, `msg-form`, `mute`. Never put server text into `innerHTML`; use
`textContent` for names, codes and messages.

### Room server (single process: static dist + rooms)

`PORT=8788 bun scripts/room-server.ts` serves `web/dist` at `/` (same file
safety and MIME rules as `scripts/serve.ts`) and the room API on the same
origin. `PORT=0` lets the OS pick a port. It prints one line:
`room server on http://127.0.0.1:<actualPort>`.

- `POST /api/rooms` body `{ boss?: number | null, size?: number }` → `201 { "code": "ABCD" }`.
- `GET /api/rooms/:CODE` → `200 { code, boss, size, players, messages }` or `404 { "error": "not_found" }`.
- `GET /ws?code=CODE&name=NAME&party=3.10.42` → WebSocket upgrade.

Messages (JSON text frames):

- Client → server: `{ "type": "chat", "text": string }`, `{ "type": "ready", "ready": boolean }`.
- Server → client on connect and on every change:
  `{ "type": "state", "code", "boss", "size", "you": playerId, "players": Player[], "messages": ChatMessage[] }`
  where `Player = { id, name, party: number[], ready: boolean }` and
  `ChatMessage = { id, fromId, from, text, at }` (`at` = epoch ms). `you` is
  the receiving player's own id, so the client can mark its row and ready
  state. `fromId` is the sender's player id: mute and own-message filtering
  use it, never the display name.
- Server → client for a new chat: `{ "type": "chat", "message": ChatMessage }`.
- Server → client on bad input or rate limit: `{ "type": "error", "message": string }`.
  A bad/expired room code sends `error` then closes with code 4004.

Limits: code is 4 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. Name 1..20
chars after trimming and removing control characters (default `"Player"`).
Names are unique per room (case-insensitive): a duplicate join becomes
`Name 2`, `Name 3`… within 20 chars. Names are labels, not identity; player
ids are the identity.
Party max 6 integers 0..9999. Text 1..280 chars after trimming. Max 20 players
per room, 50 stored messages, max 500 rooms. Chat rate limit: 5 messages per
5 seconds per connection; ready-toggle rate limit: 10 per 5 seconds per
connection; over either limit sends `error` `"slow_down"` and drops the action.
Room creation is capped at 20 per minute globally (in-memory timestamps, no IP
store) to stop squatting. Rooms are in memory only. A room is deleted at once
when its last player leaves, so chat never outlives its participants; a room
nobody ever joined is dropped after 30 minutes. Do not log names, messages or
IP addresses.

`ROOM_STATS=1` enables `GET /api/stats` → `{ "requests", "apiRequests", "bytesOut", "bytesIn" }`
for local measurement. `requests` counts HTTP requests and WS upgrades since
start; `apiRequests` counts only `/api/rooms*` and `/ws` (room traffic, not
static files or service-worker checks); `bytesOut`/`bytesIn` count HTTP
response body bytes plus WS payload bytes. The stats call itself is not
counted. Without `ROOM_STATS=1` the route returns 404.

`pipeline/checks/room.ts` starts the server on `PORT=0` with `ROOM_STATS=1`,
runs HTTP + WebSocket checks, and exits non-zero on failure. It must close the
server and all sockets.

## Licences card — owns `data/PROVENANCE.md`, `THIRD_PARTY_NOTICES.md`, `docs/RELEASE.md`, `scripts/release-gate.ts`, `pipeline/checks/release.ts`

Record the verified licence facts, the trademark finding for the name, and the
exact release blockers. `scripts/release-gate.ts` prints each blocker as
`BLOCKED: …`; exits 0 normally and exits 1 when called with `--release` while
any blocker is open. `THIRD_PARTY_NOTICES.md` includes the PvPoke MIT notice text.

## Bench card — owns `scripts/bench-efficiency.ts`, `benchmarks/efficiency.json`, `benchmarks/competitors.json`, `pipeline/checks/bench.ts`

Uses `launchBrowser()` from `scripts/browser.ts` and starts its own static
server on a free port (do not assume 5180 or 8788 is free). The integrator
owns `scripts/measure-flows.ts` and writes it after the room server lands.

- `scripts/bench-efficiency.ts`: measures install payload (raw and compressed)
  from `web/build-stats.json` + dataset manifest, cold load on a throttled page
  (4x CPU, Fast 3G-like network) to the tab bar, JS heap after opening Counters
  for Kyogre, and a scripted warm session's bytes. Writes
  `benchmarks/efficiency.json`, prints a table, appends a Markdown table to
  `process.env.GITHUB_STEP_SUMMARY` when set. `benchmarks/competitors.json`
  holds the sourced store figures (Android/iOS sizes, accounts, ads) with URLs.
  Do not claim a ratio to a competitor unless the script computes it from those
  stored figures; label installed footprint as unmeasured.
- The flow measurements (`scripts/measure-flows.ts`, integrator-owned) write
  `web/flows-stats.json` with numeric keys `flows.coldLoadCached.requests`,
  `flows.queueWait10min.requests`, `flows.raidTotal.bytes`, plus `measuredAt`
  and `definitions`. Definitions: warm install (SW active) reload request count
  from `/api/stats` delta; joining one room and staying connected with no
  polling (create POST + WS upgrade = `apiRequests` delta; protocol sends no
  periodic requests; observed for 10 s with no extra requests); bytes =
  `bytesOut + bytesIn` delta for a scripted session (warm boot, open Counters
  for Kyogre, create a room, send one chat message).

## Scripts and PWA card — owns `scripts/static.ts`, `scripts/room-proc.ts`, `scripts/serve.ts`, `scripts/room-server.ts`, `scripts/bench-efficiency.ts`, `scripts/measure-flows.ts`, `scripts/check-pwa.ts`, `docs/DEVICE_CHECK.md`

- `scripts/static.ts` (new, shared static serving):
  `export const MIME: Record<string, string>`,
  `export function staticHeaders(file: string, extra?: Record<string, string>): Record<string, string>`
  (content type, `cache-control: no-store`, `service-worker-allowed` for sw.js)
  and `export function staticFileFor(dist: string, urlPathname: string): string | null`.
  It resolves a URL pathname inside `dist` safely: decode errors, `..` escapes or
  NUL bytes return `null`; directories and missing files fall back to
  `join(dist, "index.html")`; if there is no index it returns `null`.
  `serve.ts`, `room-server.ts` and `bench-efficiency.ts` all use it instead of
  keeping their own MIME/path copies.
- `scripts/room-proc.ts` (new):
  `export async function startRoomServer(opts?: { env?: Record<string, string>; dist?: string }): Promise<{ url: string; stop(): Promise<void> }>`.
  It spawns `scripts/room-server.ts` with `PORT=0`, adds `opts.env`, passes
  `ROOM_DIST` when `opts.dist` is set, reads the printed `http://127.0.0.1:…`
  line (15 s timeout) and returns `url` plus `stop()` (kill + wait).
  `measure-flows.ts` and `check-pwa.ts` use it instead of their own spawn code.
- `room-server.ts` serves `process.env.ROOM_DIST ?? join(ROOT, "web", "dist")`
  and keeps all other behaviour (API, WS, stats, limits, headers).
- `check-pwa.ts` has 10 steps. The party step also tests local mute/unmute
  with a second player and a third player who asks for the same display name
  (server gives `Player 2`; mute and own messages still work by player id).
  Step 10, **service-worker update**: copy `web/dist` to a fresh temp folder,
  start a second room server with `{ dist: tmp }`, load the app in a new
  context, wait until the SW controls the page; append
  `window.__pgxUpdate = "v2";` to temp `app.js` and change the `VERSION`
  string in temp `sw.js`; wait until `caches.keys()` has the new cache and not
  the old one (new worker activated), reload once and require
  `window.__pgxUpdate === "v2"`, then reload offline and require the same;
  clean up context, server and temp folder in finally. Exit non-zero on any
  failure.
- `docs/DEVICE_CHECK.md`: mention the update step in the automated list; keep
  the manual real-device checklist unchanged.
- Mobile PWA checks stay as before: install fields, active SW, five tabs, no
  horizontal overflow, core taps, offline reload, cache version. Emulation is
  not a real phone.

## Fixture card — owns `pipeline/fixture.ts`, `pipeline/checks/counters.ts`, `pipeline/checks/planner.ts`, `pipeline/checks/rotation.ts`, `pipeline/rotation.ts`

`pipeline/fixture.ts` (new) removes the copied dataset-loading code:

```ts
export const ROOT: string; // repository root
export function loadDataset(): Dataset; // reads datasets/manifest.json + its output file, opens the dataset the same way the checks do today
export function moveMap(ds: Dataset): Map<string, Move>;
export function findSpecies(ds: Dataset, id: string): Species; // throws Error when the id is not in the dataset
```

Refactor the four scripts to use it. Keep every check and its count, keep exit
codes, and keep the rotation validator's messages. Run all four; each must exit 0.

## Budget flows (integrator)

`scripts/budget.ts` reads `web/flows-stats.json` for the three `flows.*` keys.
CI runs `bun scripts/measure-flows.ts` before `bun run budget:ci`, and sets
`REQUIRE_FLOWS=1` so a missing flows file fails the gate instead of passing as
pending.

## Wave 3

### RoomStore card — owns `scripts/room-store.ts` (new), `scripts/room-server.ts`, `pipeline/checks/room.ts`

Move all room business rules out of `scripts/room-server.ts` into a new pure
in-memory module `scripts/room-store.ts` with no `Bun.serve`, HTTP or socket
objects: room/player/message types, limits and constants, code generation,
name/party/text cleaning, unique display names, create/join/leave/ready/chat
operations, rate and ready timestamps, idle sweep, `fromId` on messages, and
room deletion when the last player leaves. `room-server.ts` keeps env/config,
static serving, HTTP routes, WebSocket open/message/close glue, byte/request
stats and JSON frame sending, and must be under 260 lines. Protocol, status
texts, limits, error codes and behaviour stay identical. All 57 checks in
`pipeline/checks/room.ts` must pass; the card may add direct store checks.

### BudgetBench card — owns `budget.json`, `scripts/budget.ts`, `pipeline/checks/bench.ts`

Enforce the benchmark as caps in the budget gate (cap-only, like flows; no
baseline ratchet because timings are noisy):

```
bench.installRawBytes        204800
bench.installTransferBytes    65536
bench.coldLoadMsMedian         3000
bench.jsHeapKB                10240
bench.warmSessionBytes         4096
bench.warmSessionRequests         4
```

`scripts/budget.ts` reads `benchmarks/efficiency.json` (`values.installRawBytes`,
`installTransferBytes`, `coldLoadMsMedian`, `jsHeapKB`, `warmSessionBytes`,
`warmSessionRequests`) and maps them to the six `bench.*` keys. Missing or
non-numeric bench values are a hard FAIL with a message to run
`bun run bench:efficiency` (they do not depend on `REQUIRE_FLOWS`). `--update`
never writes `bench.*` or `flows.*` into the baseline. `pipeline/checks/bench.ts`
also reads `budget.json` and checks every one of the six caps exists, is a
positive number, and the measured value is within it. Expected gate output:
18 pass, 0 pending, 0 fail (run the benchmark first so the file matches the
current build).

### VerifyCI card — owns `pipeline/fixture.ts`, `pipeline/verify.ts`, `pipeline/checks/workflow.ts` (new)

- `pipeline/verify.ts` opens the committed dataset through `loadDataset()` from
  `pipeline/fixture.ts` (drop its copied manifest + blob loader). Full and
  `--dataset-only` modes keep the same checks and output.
- `pipeline/checks/workflow.ts` checks the CI plumbing without running GitHub:
  `.github/workflows/budget.yml` contains the steps `bun install --frozen-lockfile`,
  `bun run typecheck`, `bun run verify`, `bun run rotation:check`,
  `bun run release:check`, `bun run build:web`, `bunx playwright install --with-deps chromium`,
  `bun run bench:efficiency`, the checks loop over `pipeline/checks/*.ts`,
  `bun run check:pwa`, `bun run measure:flows`, `REQUIRE_FLOWS=1 bun run budget:ci`;
  `build:web` comes before `bench:efficiency`, which comes before the checks
  loop, which comes before `check:pwa`, then `measure:flows`, then the budget
  gate. Every package.json script name referenced by the workflow exists, and
  every file path it references exists. Every top-level `scripts/*.ts` and
  `pipeline/*.ts` file (not `pipeline/checks/*`) is reachable from a workflow
  entry point through package scripts or relative imports. `budget.json` has
  an empty `pending` object. Plain checks, exit 0/1, short OK line.

### PartyClient card — owns `web/src/room-client.ts` (new), `web/src/party-room.ts`

Split the room socket transport out of the DOM layer. `web/src/room-client.ts`
has no DOM access and exports:

```ts
export interface PartyPlayer { id: string; name: string; party: number[]; ready: boolean }
export interface ChatMessage { id: string; fromId: string; from: string; text: string; at: number }
export interface RoomState {
  type: "state"; code: string; boss: number | null; size: number; you?: string;
  players: PartyPlayer[]; messages: ChatMessage[];
}
export type RoomEvent =
  | { type: "open" }
  | { type: "state"; state: RoomState }
  | { type: "chat"; message: ChatMessage }
  | { type: "error"; message: string }
  | { type: "close"; code: number; wasClean: boolean };
export interface RoomClient {
  connect(input: { code: string; name: string; party: string }): boolean; // same-origin ws/wss /ws?code=…&name=…&party=…
  send(payload: { type: "chat"; text: string } | { type: "ready"; ready: boolean }): boolean; // false if not open
  close(): void; // no events after close()
  isOpen(): boolean;
}
export function createRoomClient(onEvent: (event: RoomEvent) => void): RoomClient;
```

`mountParty` keeps the same DOM, classes, text, status strings and error
mapping (`slow_down` → "Slow down: too many messages.", close 4004/4005,
"Left the room."/"Disconnected."), local mute by player id, unique-name
rendering and share card. Keep `PartyHost` and `mountParty` exports. No other
web file changes.

### MainCore card (wave 4) — owns `web/src/hash.ts` (new), `web/src/main.ts`, `web/src/state.ts`, `web/src/views/calc.ts`, `web/src/views/counters.ts`, `web/src/views/raids.ts`, `pipeline/checks/hash.ts` (new)

- `web/src/hash.ts` is pure (no DOM/location/window):

```ts
export interface HashClock { timer: TimerState; boss: number }
// hash may include a leading '#'. Valid t (finite > 0) and k ('egg' | 'raid');
// optional b integer >= 0, else -1. Returns null when t/k are invalid.
export function parseClockHash(hash: string): HashClock | null;
// null when there is no 'p' param or it decodes to an empty list.
export function parsePartyHash(hash: string, speciesCount: number): number[] | null;
// "" for null timer; else t=<start>&k=<kind> plus &b=<timer.boss> when bossName is non-null.
export function clockShareHash(timer: TimerState | null, bossName: string | null): string;
```

- `views/calc.ts` owns `updateRank` and `computeSpreads` (using `api.app`,
  `api.ctx()`, `api.render()`, `rankCard`, `rankSpread`, `bestSpreads`).
  `views/counters.ts` owns `computeCounters(api)` with a module-level memo
  keyed by dataset identity + boss, exported so `main.ts` can call it from
  `openCountersFor`. Behaviour and render order stay the same.
- `AppApi` drops `computeCounters`, `updateRank`, `computeSpreads`; it keeps
  `app`, `ctx`, `render`, `search`, `saveTeam`, `copyText`, `ensureRotation`,
  `openCountersFor`.
- `main.ts` uses `parseClockHash`/`parsePartyHash`; `views/raids.ts` uses
  `clockShareHash` for the share button. `main.ts` no longer imports rank or
  counter code.
- `pipeline/checks/hash.ts`: plain checks (exit 0/1, short OK line) for clock
  parse (egg/raid, boss, missing/invalid t and k, leading '#', hash without
  '#'), party parse (valid, duplicates, out-of-range, missing, empty), and
  round-trip `clockShareHash` → `parseClockHash` with and without a boss.
- Verify after integration: typecheck, `bun pipeline/checks/hash.ts`, build,
  and the PWA check (rank card, planner, counters, shared clock/party links).
